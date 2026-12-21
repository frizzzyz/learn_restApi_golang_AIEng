import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ShiftPage } from "../pages/shift";
import { PosProvider } from "../store/pos";
import type { Shift } from "../lib/types";
import {
  apiFail,
  apiOk,
  createFetchMock,
  emptyCatalogPage,
  seedSession,
} from "../test/mock-api";

function makeShift(overrides: Partial<Shift> = {}): Shift {
  return {
    id: 5,
    user_id: 1,
    revision: 2,
    opened_at: "2026-12-21T08:00:00Z",
    closed_at: null,
    transaction_count: 3,
    cash_total: "50000.00",
    counted_cash: "0.00",
    difference: "-50000.00",
    ...overrides,
  };
}

function countedPreview(base: Shift, cash: string, revision = base.revision): Shift {
  return {
    ...base,
    revision,
    counted_cash: Number(cash).toFixed(2),
    difference: (Number(cash) - Number(base.cash_total)).toFixed(2),
  };
}

function renderShiftPage() {
  return render(
    <PosProvider>
      <MemoryRouter initialEntries={["/shift"]}>
        <Routes>
          <Route path="/shift" element={<ShiftPage />} />
          <Route path="/login" element={<div>Halaman masuk</div>} />
          <Route path="*" element={<div>Halaman lain</div>} />
        </Routes>
      </MemoryRouter>
    </PosProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  seedSession("cashier");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ShiftPage", () => {
  it("membuka shift eksplisit, pratinjau, koreksi membatalkan pratinjau, lalu tutup dengan nominal yang ditinjau", async () => {
    const user = userEvent.setup();
    const state: { current: Shift | null } = { current: null };
    const previewBodies: unknown[] = [];
    const closeBodies: unknown[] = [];
    let closedReport: Shift | null = null;

    const fetchMock = createFetchMock((req) => {
      if (req.method === "GET" && req.path.startsWith("/products")) return apiOk(emptyCatalogPage);
      if (req.method === "GET" && req.path === "/tables") return apiOk([]);
      if (req.method === "GET" && req.path === "/shifts/current") {
        return state.current ? apiOk(state.current) : apiFail(404, "tidak ada shift terbuka");
      }
      if (req.method === "POST" && req.path === "/shifts/open") {
        state.current = makeShift();
        return apiOk(state.current, 201);
      }
      if (req.method === "POST" && req.path === "/shifts/5/preview") {
        previewBodies.push(req.body);
        return apiOk(countedPreview(state.current!, req.body.counted_cash));
      }
      if (req.method === "POST" && req.path === "/shifts/5/close") {
        closeBodies.push(req.body);
        closedReport = {
          ...state.current!,
          revision: state.current!.revision + 1,
          closed_at: "2026-12-21T09:00:00Z",
          counted_cash: req.body.counted_cash,
          difference: (Number(req.body.counted_cash) - Number(state.current!.cash_total)).toFixed(2),
        };
        state.current = null;
        return apiOk(closedReport);
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderShiftPage();

    expect(await screen.findByText("Belum ada shift terbuka")).toBeInTheDocument();
    const openButton = screen.getByRole("button", { name: "Buka shift" });
    expect(openButton).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Saya ingin membuka shift baru/ }));
    expect(openButton).toBeEnabled();
    await user.click(openButton);

    expect(await screen.findByText("Shift aktif #5")).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/shifts/open"))).toHaveLength(1);

    const input = screen.getByLabelText("Uang fisik hasil penjualan");
    await user.type(input, "50000.5");
    await user.click(screen.getByRole("button", { name: "Hitung pratinjau" }));

    expect(await screen.findByText("Pratinjau untuk ditinjau")).toBeInTheDocument();
    expect(previewBodies).toEqual([{ counted_cash: "50000.5" }]);

    const closeButton = () => screen.getByRole("button", { name: "Tutup shift" });
    expect(closeButton()).toBeDisabled();

    // Koreksi nominal wajib membatalkan pratinjau dan centang konfirmasi.
    await user.clear(input);
    await user.type(input, "50000.25");
    expect(screen.queryByText("Pratinjau untuk ditinjau")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tutup shift" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Saya sudah meninjau jumlah transaksi/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hitung pratinjau" }));
    expect(await screen.findByText("Pratinjau untuk ditinjau")).toBeInTheDocument();
    expect(previewBodies).toEqual([{ counted_cash: "50000.5" }, { counted_cash: "50000.25" }]);
    expect(screen.getByText("Rp0,25")).toBeInTheDocument();
    expect(closeButton()).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", { name: /Saya sudah meninjau jumlah transaksi/ }),
    );
    expect(closeButton()).toBeEnabled();
    await user.click(closeButton());

    expect(await screen.findByText("Laporan shift tersimpan")).toBeInTheDocument();
    expect(closeBodies).toEqual([
      { revision: 2, counted_cash: "50000.25", confirm: true },
    ]);
    expect(screen.queryByLabelText("Uang fisik hasil penjualan")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tutup shift" })).not.toBeInTheDocument();
  });

  it("409 revision stale wajib memuat pratinjau terbaru dan konfirmasi ulang", async () => {
    const user = userEvent.setup();
    const state: { current: Shift | null } = { current: makeShift() };
    const previewBodies: unknown[] = [];
    const closeBodies: Array<Record<string, unknown>> = [];

    const fetchMock = createFetchMock((req) => {
      if (req.method === "GET" && req.path.startsWith("/products")) return apiOk(emptyCatalogPage);
      if (req.method === "GET" && req.path === "/tables") return apiOk([]);
      if (req.method === "GET" && req.path === "/shifts/current") {
        return state.current ? apiOk(state.current) : apiFail(404, "tidak ada shift terbuka");
      }
      if (req.method === "POST" && req.path === "/shifts/5/preview") {
        previewBodies.push(req.body);
        return apiOk(countedPreview(state.current!, req.body.counted_cash));
      }
      if (req.method === "POST" && req.path === "/shifts/5/close") {
        closeBodies.push(req.body);
        if (closeBodies.length === 1) {
          // Penjualan baru masuk sebelum close: revision dan total berubah.
          state.current = makeShift({ revision: 3, cash_total: "60000.00", transaction_count: 4 });
          return apiFail(409, "ringkasan berubah, tinjau pratinjau terbaru");
        }
        return apiOk({
          ...state.current!,
          revision: 4,
          closed_at: "2026-12-21T09:00:00Z",
          counted_cash: req.body.counted_cash,
          difference: (Number(req.body.counted_cash) - Number(state.current!.cash_total)).toFixed(2),
        });
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderShiftPage();
    expect(await screen.findByText("Shift aktif #5")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Uang fisik hasil penjualan"), "50000.25");
    await user.click(screen.getByRole("button", { name: "Hitung pratinjau" }));
    expect(await screen.findByText("Pratinjau untuk ditinjau")).toBeInTheDocument();
    await user.click(
      screen.getByRole("checkbox", { name: /Saya sudah meninjau jumlah transaksi/ }),
    );
    await user.click(screen.getByRole("button", { name: "Tutup shift" }));

    expect(await screen.findByText(/tinjau pratinjau terbaru/i)).toBeInTheDocument();
    // Tidak ada retry otomatis: pratinjau lama hilang dan pengguna harus meninjau ulang.
    expect(screen.queryByText("Pratinjau untuk ditinjau")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tutup shift" })).not.toBeInTheDocument();
    expect(closeBodies).toHaveLength(1);
    expect(previewBodies).toHaveLength(1);
    await waitFor(() => expect(screen.getByText(/revisi 3/)).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Hitung pratinjau" }));
    expect(await screen.findByText("Pratinjau untuk ditinjau")).toBeInTheDocument();
    expect(previewBodies).toHaveLength(2);
    const previewRegion = screen.getByRole("region", { name: "Pratinjau untuk ditinjau" });
    expect(within(previewRegion).getByText("Selisih kurang")).toBeInTheDocument();
    expect(within(previewRegion).getByText("-Rp9.999,75")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tutup shift" })).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", { name: /Saya sudah meninjau jumlah transaksi/ }),
    );
    await user.click(screen.getByRole("button", { name: "Tutup shift" }));

    expect(await screen.findByText("Laporan shift tersimpan")).toBeInTheDocument();
    expect(closeBodies).toEqual([
      { revision: 2, counted_cash: "50000.25", confirm: true },
      { revision: 3, counted_cash: "50000.25", confirm: true },
    ]);
  });

  it("respons hilang tidak auto-close atau retry; pengguna memeriksa status shift dulu", async () => {
    const user = userEvent.setup();
    const state: { current: Shift | null } = { current: makeShift() };
    let closeCalls = 0;

    const fetchMock = createFetchMock((req) => {
      if (req.method === "GET" && req.path.startsWith("/products")) return apiOk(emptyCatalogPage);
      if (req.method === "GET" && req.path === "/tables") return apiOk([]);
      if (req.method === "GET" && req.path === "/shifts/current") {
        return state.current ? apiOk(state.current) : apiFail(404, "tidak ada shift terbuka");
      }
      if (req.method === "POST" && req.path === "/shifts/5/preview") {
        return apiOk(countedPreview(state.current!, req.body.counted_cash));
      }
      if (req.method === "POST" && req.path === "/shifts/5/close") {
        closeCalls += 1;
        // Server mungkin sudah menutup shift, tetapi respons tidak sampai ke browser.
        state.current = null;
        return Promise.reject(new TypeError("network lost"));
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    renderShiftPage();
    expect(await screen.findByText("Shift aktif #5")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Uang fisik hasil penjualan"), "50000.25");
    await user.click(screen.getByRole("button", { name: "Hitung pratinjau" }));
    expect(await screen.findByText("Pratinjau untuk ditinjau")).toBeInTheDocument();
    await user.click(
      screen.getByRole("checkbox", { name: /Saya sudah meninjau jumlah transaksi/ }),
    );
    await user.click(screen.getByRole("button", { name: "Tutup shift" }));

    expect(await screen.findByText("Status penutupan shift belum pasti")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/tidak diterima/i);
    expect(screen.queryByRole("button", { name: "Tutup shift" })).not.toBeInTheDocument();
    expect(closeCalls).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(closeCalls).toBe(1);

    await user.click(screen.getByRole("button", { name: "Periksa status shift" }));
    expect(
      await screen.findByText(/Shift sudah tidak aktif di server/i),
    ).toBeInTheDocument();
    expect(closeCalls).toBe(1);
    expect(screen.queryByLabelText("Uang fisik hasil penjualan")).not.toBeInTheDocument();
  });
});
