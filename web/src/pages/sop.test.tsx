import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SopPage } from "../pages/sop";
import { PosProvider } from "../store/pos";
import type { SOPDraft, SOPSource } from "../lib/types";
import {
  apiFail,
  apiOk,
  createFetchMock,
  emptyCatalogPage,
  seedSession,
} from "../test/mock-api";

const payload =
  '{ "instructions": ["Hanya gunakan SOP berikut."], "sources": ["Periksa pesanan sebelum konfirmasi."] }';

const source: SOPSource = {
  id: 1,
  text: "Periksa pesanan sebelum konfirmasi.",
  created_by: 1,
  created_at: "2026-12-21T08:00:00Z",
};

function makeDraft(overrides: Partial<SOPDraft> = {}): SOPDraft {
  return {
    id: 10,
    page: "payment",
    role: "cashier",
    source_ids: [1],
    payload,
    body: "",
    status: "preview",
    revision: 1,
    base_version: 0,
    created_by: 1,
    published_by: null,
    created_at: "2026-12-21T08:00:00Z",
    updated_at: "2026-12-21T08:00:00Z",
    ...overrides,
  };
}

function baseRoutes(req: {
  method: string;
  path: string;
}) {
  if (req.method === "GET" && req.path.startsWith("/products")) return apiOk(emptyCatalogPage);
  if (req.method === "GET" && req.path === "/tables") return apiOk([]);
  if (req.method === "GET" && req.path === "/shifts/current") {
    return apiFail(404, "tidak ada shift terbuka");
  }
  return undefined;
}

function renderSop() {
  return render(
    <PosProvider>
      <MemoryRouter initialEntries={["/sop"]}>
        <Routes>
          <Route path="/sop" element={<SopPage />} />
          <Route path="/login" element={<div>Halaman masuk</div>} />
          <Route path="*" element={<div>Halaman lain</div>} />
        </Routes>
      </MemoryRouter>
    </PosProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  seedSession("owner");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SopPage khusus owner/admin", () => {
  it("menolak akses kasir tanpa memanggil endpoint SOP", async () => {
    seedSession("cashier");
    const fetchMock = createFetchMock((req) => baseRoutes(req));
    vi.stubGlobal("fetch", fetchMock);

    renderSop();

    expect(await screen.findByText("Halaman ini khusus owner dan admin")).toBeInTheDocument();
    const sopCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes("/sop/"));
    expect(sopCalls).toHaveLength(0);
  });

  it("menambah sumber hanya dengan consent, mengirim redact, dan menampilkan hasil masking", async () => {
    const user = userEvent.setup();
    const posted: unknown[] = [];
    const previewBodies: unknown[] = [];
    const fetchMock = createFetchMock((req) => {
      const base = baseRoutes(req);
      if (base) return base;
      if (req.method === "GET" && req.path === "/sop/sources") return apiOk([]);
      if (req.method === "GET" && req.path === "/sop/drafts") return apiOk([]);
      if (req.method === "POST" && req.path === "/sop/drafts") {
        previewBodies.push(req.body);
        return apiOk(
          makeDraft({
            id: 12,
            page: req.body.page,
            role: req.body.role,
            source_ids: req.body.source_ids,
            payload: '{"sources":["Hubungi [DISAMARKAN] di [DISAMARKAN]."]}',
          }),
          201,
        );
      }
      if (req.method === "POST" && req.path === "/sop/sources") {
        posted.push(req.body);
        return apiOk(
          {
            source: {
              id: 99,
              text: "Hubungi [DISAMARKAN] di [DISAMARKAN].",
              created_by: 1,
              created_at: "2026-12-21T08:00:00Z",
            },
            masking_version: "go-local-v1",
          },
          201,
        );
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderSop();
    await screen.findByText("Belum ada sumber SOP");

    await user.type(screen.getByLabelText("Teks SOP yang diizinkan"), "Hubungi Budi di 08123456789.");
    await user.type(
      screen.getByLabelText("Nilai yang wajib disamarkan (redact)"),
      "Budi",
    );
    await user.click(screen.getByRole("button", { name: "Siapkan sumber tersamar" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Centang pernyataan/i);
    expect(posted).toHaveLength(0);

    await user.click(
      screen.getByRole("checkbox", { name: /Saya menyatakan teks di atas hanya berisi SOP/ }),
    );
    await user.click(screen.getByRole("button", { name: "Siapkan sumber tersamar" }));

    expect(await screen.findByText("Tinjau hasil masking sumber #99")).toBeInTheDocument();
    expect(posted).toEqual([
      {
        text: "Hubungi Budi di 08123456789.",
        redact: ["Budi"],
        sop_only: true,
      },
    ]);
    expect(screen.getByText(/Masking go-local-v1/)).toBeInTheDocument();
    expect(screen.getAllByText("Hubungi [DISAMARKAN] di [DISAMARKAN].").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Teks SOP yang diizinkan")).toHaveValue("");
    expect(
      screen.getByRole("checkbox", { name: /Saya menyatakan teks di atas hanya berisi SOP/ }),
    ).not.toBeChecked();

    // Pratinjau lokal memerlukan pilihan 1-10 sumber dan mengirim page/role/source_ids.
    const previewButton = screen.getByRole("button", { name: "Buat pratinjau draf" });
    expect(previewButton).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Sumber #99/ }));
    expect(previewButton).toBeEnabled();
    await user.selectOptions(screen.getByLabelText("Halaman panduan"), "payment");
    await user.selectOptions(screen.getByLabelText("Peran target"), "admin");
    await user.click(previewButton);

    expect(previewBodies).toEqual([
      { page: "payment", role: "admin", source_ids: [99] },
    ]);
    expect(await screen.findByText("3. Draf #12")).toBeInTheDocument();
    expect(screen.getByTestId("sop-payload")).toHaveTextContent(
      '{"sources":["Hubungi [DISAMARKAN] di [DISAMARKAN]."]}',
    );
  });

  it("menampilkan payload asli, mengirim hanya setelah consent, lalu edit dan terbit terpisah", async () => {
    const user = userEvent.setup();
    const state: { draft: SOPDraft } = { draft: makeDraft() };
    const generateBodies: unknown[] = [];
    const editBodies: unknown[] = [];
    const publishBodies: unknown[] = [];

    const fetchMock = createFetchMock((req) => {
      const base = baseRoutes(req);
      if (base) return base;
      if (req.method === "GET" && req.path === "/sop/sources") return apiOk([source]);
      if (req.method === "GET" && req.path === "/sop/drafts") return apiOk([state.draft]);
      if (req.method === "GET" && req.path === "/sop/drafts/10") return apiOk(state.draft);
      if (req.method === "POST" && req.path === "/sop/drafts/10/generate") {
        generateBodies.push(req.body);
        state.draft = makeDraft({
          status: "review",
          revision: 2,
          body: "Draf hasil Gemini.",
          updated_at: "2026-12-21T08:10:00Z",
        });
        return apiOk(state.draft);
      }
      if (req.method === "PUT" && req.path === "/sop/drafts/10") {
        editBodies.push(req.body);
        state.draft = makeDraft({
          status: "review",
          revision: 3,
          body: req.body.body,
          updated_at: "2026-12-21T08:20:00Z",
        });
        return apiOk(state.draft);
      }
      if (req.method === "POST" && req.path === "/sop/drafts/10/publish") {
        publishBodies.push(req.body);
        state.draft = makeDraft({
          status: "published",
          revision: 4,
          body: "Isi baru yang sudah ditinjau.",
          base_version: 5,
          published_by: 1,
          updated_at: "2026-12-21T08:30:00Z",
        });
        return apiOk({
          page: "payment",
          role: "cashier",
          body: "Isi baru yang sudah ditinjau.",
          version: 6,
          draft_id: 10,
        });
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderSop();
    await user.click(await screen.findByRole("button", { name: "Muat" }));

    await waitFor(() =>
      expect(screen.getByTestId("sop-payload")).toHaveTextContent(payload),
    );
    expect(screen.getByTestId("sop-payload").textContent).toBe(payload);
    expect(screen.getAllByText(source.text).length).toBeGreaterThan(0);
    expect(
      screen.getByText(/Payload lengkap yang akan dikirim ke Gemini/),
    ).toBeInTheDocument();

    const generateButton = screen.getByRole("button", {
      name: "Setujui dan kirim ke Gemini",
    });
    expect(generateButton).toBeDisabled();
    await user.click(
      screen.getByRole("checkbox", { name: /Saya sudah meninjau seluruh payload dan sumber/ }),
    );
    expect(generateButton).toBeDisabled();
    await user.click(
      screen.getByRole("checkbox", { name: /Saya menyatakan materi ini hanya SOP yang diizinkan/ }),
    );
    expect(generateButton).toBeEnabled();
    await user.click(generateButton);

    expect(await screen.findByText(/Draf tinjauan diterima/)).toBeInTheDocument();
    expect(generateBodies).toEqual([
      {
        revision: 1,
        reviewed_payload: payload,
        confirm_send: true,
        sop_only: true,
      },
    ]);

    const bodyEditor = screen.getByLabelText("Isi draf");
    expect(bodyEditor).toHaveValue("Draf hasil Gemini.");

    const publishButton = screen.getByRole("button", { name: "Terbitkan panduan" });
    expect(publishButton).toBeDisabled();
    const publishConsent = screen.getByRole("checkbox", {
      name: /Saya sudah meninjau sumber dan isi tersimpan draf/,
    });
    await user.click(publishConsent);
    expect(publishButton).toBeEnabled();

    // Edit yang belum tersimpan wajib mengunci penerbitan dan mengulang konfirmasi.
    await user.clear(bodyEditor);
    await user.type(bodyEditor, "Isi baru yang sudah ditinjau.");
    expect(screen.getByText(/Perubahan belum tersimpan/)).toBeInTheDocument();
    expect(publishButton).toBeDisabled();
    expect(publishConsent).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Simpan perubahan" }));
    expect(await screen.findByText(/Perubahan tersimpan pada revisi 3/)).toBeInTheDocument();
    expect(editBodies).toEqual([{ revision: 2, body: "Isi baru yang sudah ditinjau." }]);
    expect(screen.getByLabelText("Isi draf")).toHaveValue("Isi baru yang sudah ditinjau.");

    const publishButtonAfterEdit = screen.getByRole("button", { name: "Terbitkan panduan" });
    expect(publishButtonAfterEdit).toBeDisabled();
    const publishConsentAfterEdit = screen.getByRole("checkbox", {
      name: /Saya sudah meninjau sumber dan isi tersimpan draf/,
    });
    expect(publishConsentAfterEdit).not.toBeChecked();
    await user.click(publishConsentAfterEdit);
    expect(publishButtonAfterEdit).toBeEnabled();
    await user.click(publishButtonAfterEdit);

    expect(await screen.findByText(/diterbitkan sebagai versi 6/)).toBeInTheDocument();
    expect(publishBodies).toEqual([{ revision: 3, confirm: true }]);
    expect(await screen.findByText(/Draf ini sudah menjadi panduan terbit/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Terbitkan panduan" })).not.toBeInTheDocument();
  });

  it("respons generate hilang tidak retry; status dimuat manual lalu draf generating ditolak manual", async () => {
    const user = userEvent.setup();
    const state: { draft: SOPDraft } = { draft: makeDraft() };
    let generateCalls = 0;
    const rejectBodies: unknown[] = [];

    const fetchMock = createFetchMock((req) => {
      const base = baseRoutes(req);
      if (base) return base;
      if (req.method === "GET" && req.path === "/sop/sources") return apiOk([source]);
      if (req.method === "GET" && req.path === "/sop/drafts") return apiOk([state.draft]);
      if (req.method === "GET" && req.path === "/sop/drafts/10") return apiOk(state.draft);
      if (req.method === "POST" && req.path === "/sop/drafts/10/generate") {
        generateCalls += 1;
        // Backend sempat menandai generating, tetapi respons hilang di jaringan.
        state.draft = makeDraft({ status: "generating", revision: 2 });
        return Promise.reject(new TypeError("response lost"));
      }
      if (req.method === "POST" && req.path === "/sop/drafts/10/reject") {
        rejectBodies.push(req.body);
        state.draft = makeDraft({ status: "rejected", revision: 3, payload: payload });
        return apiOk(state.draft);
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderSop();
    await user.click(await screen.findByRole("button", { name: "Muat" }));
    await waitFor(() => expect(screen.getByTestId("sop-payload")).toBeInTheDocument());

    await user.click(
      screen.getByRole("checkbox", { name: /Saya sudah meninjau seluruh payload dan sumber/ }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: /Saya menyatakan materi ini hanya SOP yang diizinkan/ }),
    );
    await user.click(screen.getByRole("button", { name: "Setujui dan kirim ke Gemini" }));

    expect(await screen.findByText(/Respons server tidak diterima/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Setujui dan kirim ke Gemini" })).not.toBeInTheDocument();
    expect(generateCalls).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(generateCalls).toBe(1);

    // Pratinjau baru diblokir selama status hasil generate belum dipastikan.
    await user.click(screen.getByRole("checkbox", { name: /Sumber #1/ }));
    expect(screen.getByRole("button", { name: "Buat pratinjau draf" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Muat status draf" }));
    expect(await screen.findByText(/Draf sedang dalam proses pembuatan/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Setujui dan kirim ke Gemini" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buat pratinjau draf" })).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", { name: /Saya yakin menolak draf #10 revisi 2/ }),
    );
    await user.click(screen.getByRole("button", { name: "Tolak draf" }));
    expect(await screen.findByText(/Draf #10 ditolak/)).toBeInTheDocument();
    expect(rejectBodies).toEqual([{ revision: 2, confirm: true }]);
    expect(generateCalls).toBe(1);
  });

  it("edit draf published memakai ID baru dari respons dan draf lama tidak ditimpa", async () => {
    const user = userEvent.setup();
    const published = makeDraft({
      id: 20,
      status: "published",
      revision: 5,
      body: "Isi terbit lama.",
      base_version: 5,
      published_by: 1,
    });
    const forked = makeDraft({
      id: 21,
      status: "review",
      revision: 1,
      body: "Isi revisi baru.",
      base_version: 6,
    });
    const state: { draft: SOPDraft; drafts: SOPDraft[] } = { draft: published, drafts: [published] };
    const putBodies: Array<{ path: string; body: unknown }> = [];

    const fetchMock = createFetchMock((req) => {
      const base = baseRoutes(req);
      if (base) return base;
      if (req.method === "GET" && req.path === "/sop/sources") return apiOk([source]);
      if (req.method === "GET" && req.path === "/sop/drafts") return apiOk(state.drafts);
      if (req.method === "GET" && req.path === "/sop/drafts/20") return apiOk(published);
      if (req.method === "GET" && req.path === "/sop/drafts/21") return apiOk(forked);
      if (req.method === "PUT" && req.path === "/sop/drafts/20") {
        putBodies.push({ path: req.path, body: req.body });
        state.draft = forked;
        state.drafts = [forked, published];
        return apiOk(forked);
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderSop();
    await user.click(await screen.findByRole("button", { name: "Muat" }));
    await waitFor(() => expect(screen.getByLabelText("Isi untuk draf revisi baru")).toHaveValue("Isi terbit lama."));
    expect(screen.getByRole("button", { name: "Simpan sebagai draf revisi baru" })).toBeDisabled();

    await user.clear(screen.getByLabelText("Isi untuk draf revisi baru"));
    await user.type(screen.getByLabelText("Isi untuk draf revisi baru"), "Isi revisi baru.");
    await user.click(screen.getByRole("button", { name: "Simpan sebagai draf revisi baru" }));

    expect(await screen.findByText(/Draf baru #21 berstatus Tinjauan/)).toBeInTheDocument();
    expect(putBodies).toEqual([
      { path: "/sop/drafts/20", body: { revision: 5, body: "Isi revisi baru." } },
    ]);
    expect(screen.getByText("3. Draf #21")).toBeInTheDocument();
    expect(screen.queryByText("3. Draf #20")).not.toBeInTheDocument();
    expect(await screen.findByLabelText("Isi draf")).toHaveValue("Isi revisi baru.");
  });

  it("konflik publish 409 memuat draf terbaru dan mengunci konfirmasi ulang", async () => {
    const user = userEvent.setup();
    const state: { draft: SOPDraft } = {
      draft: makeDraft({ id: 30, status: "review", revision: 3, body: "Isi awal." }),
    };
    let publishCalls = 0;
    let detailCalls = 0;

    const fetchMock = createFetchMock((req) => {
      const base = baseRoutes(req);
      if (base) return base;
      if (req.method === "GET" && req.path === "/sop/sources") return apiOk([source]);
      if (req.method === "GET" && req.path === "/sop/drafts") return apiOk([state.draft]);
      if (req.method === "GET" && req.path === "/sop/drafts/30") {
        detailCalls += 1;
        return apiOk(state.draft);
      }
      if (req.method === "POST" && req.path === "/sop/drafts/30/publish") {
        publishCalls += 1;
        state.draft = makeDraft({
          id: 30,
          status: "review",
          revision: 4,
          body: "Isi terbaru dari server.",
        });
        return apiFail(409, "panduan terbit berubah, buat draf baru dari versi terbaru");
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderSop();
    await user.click(await screen.findByRole("button", { name: "Muat" }));
    await waitFor(() => expect(screen.getByLabelText("Isi draf")).toHaveValue("Isi awal."));
    const callsBeforePublish = detailCalls;

    const consent = screen.getByRole("checkbox", {
      name: /Saya sudah meninjau sumber dan isi tersimpan draf/,
    });
    await user.click(consent);
    await user.click(screen.getByRole("button", { name: "Terbitkan panduan" }));

    expect(await screen.findByText(/panduan terbit berubah/)).toBeInTheDocument();
    expect(publishCalls).toBe(1);
    await waitFor(() => expect(detailCalls).toBe(callsBeforePublish + 1));
    expect(screen.getByLabelText("Isi draf")).toHaveValue("Isi terbaru dari server.");
    const consentAfter = screen.getByRole("checkbox", {
      name: /Saya sudah meninjau sumber dan isi tersimpan draf/,
    });
    expect(consentAfter).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Terbitkan panduan" })).toBeDisabled();
  });
});
