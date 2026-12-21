import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TablePage } from "../pages/tables";
import { PosProvider } from "../store/pos";
import type { DiningTable, Guide } from "../lib/types";
import {
  apiOk,
  createFetchMock,
  emptyCatalogPage,
  seedSession,
} from "../test/mock-api";

const tables: DiningTable[] = [
  {
    id: 1,
    name: "Meja 1",
    capacity: 4,
    status: "available",
    updated_at: "2026-12-21T08:00:00Z",
  },
  {
    id: 2,
    name: "Meja 2",
    capacity: 2,
    status: "booked",
    updated_at: "2026-12-21T08:00:00Z",
  },
];

function renderTablePage() {
  return render(
    <PosProvider>
      <MemoryRouter initialEntries={["/table"]}>
        <Routes>
          <Route path="/table" element={<TablePage />} />
          <Route path="*" element={<div>Halaman lain</div>} />
        </Routes>
      </MemoryRouter>
    </PosProvider>,
  );
}

function setup(role: "owner" | "cashier", guideBody: string) {
  const state = { tables: tables.map((table) => ({ ...table })), patches: [] as unknown[] };
  const fetchMock = createFetchMock((req) => {
    if (req.method === "GET" && req.path.startsWith("/products")) return apiOk(emptyCatalogPage);
    if (req.method === "GET" && req.path === "/tables") return apiOk(state.tables);
    if (req.method === "GET" && req.path === "/shifts/current") {
      return { ok: false, status: 404, json: async () => ({ success: false, message: "tidak ada shift terbuka" }) } as Response;
    }
    if (req.method === "GET" && req.path === "/guides?page=tables") {
      const guide: Guide = {
        page: "tables",
        role,
        body: guideBody,
        version: role === "owner" ? 0 : 3,
        draft_id: null,
      };
      return apiOk(guide);
    }
    if (req.method === "PATCH" && req.path === "/tables/1/status") {
      state.patches.push(req.body);
      const updated = { ...state.tables[0], status: req.body.status, updated_at: "2026-12-21T09:00:00Z" };
      state.tables[0] = updated;
      return apiOk(updated);
    }
    return undefined;
  });
  vi.stubGlobal("fetch", fetchMock);
  return { state, fetchMock };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TablePage", () => {
  it("owner/admin mengubah status meja hanya setelah konfirmasi manual", async () => {
    seedSession("owner");
    const user = userEvent.setup();
    const { state } = setup("owner", "Panduan bawaan untuk owner: konfirmasi perubahan status.");

    renderTablePage();

    expect(await screen.findByText(/Panduan bawaan untuk owner/)).toBeInTheDocument();
    const select = await screen.findByLabelText("Status Meja 1");
    expect(select).toHaveValue("available");

    await user.selectOptions(select, "booked");
    expect(state.patches).toHaveLength(0);
    expect(
      screen.getByText(/Ubah Meja 1 dari Tersedia menjadi Dipesan\?/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Batal" }));
    expect(state.patches).toHaveLength(0);
    expect(screen.getByLabelText("Status Meja 1")).toHaveValue("available");

    await user.selectOptions(screen.getByLabelText("Status Meja 1"), "maintenance");
    await user.click(screen.getByRole("button", { name: "Konfirmasi" }));

    await waitFor(() => expect(state.patches).toEqual([{ status: "maintenance" }]));
    await waitFor(() => expect(screen.getByLabelText("Status Meja 1")).toHaveValue("maintenance"));
    expect(state.patches).toHaveLength(1);
  });

  it("kasir hanya membaca status meja tanpa kontrol ubah", async () => {
    seedSession("cashier");
    setup("cashier", "Panduan kasir: hanya owner atau admin yang dapat mengubah status meja.");

    renderTablePage();

    expect(
      await screen.findByText(/Panduan kasir: hanya owner atau admin/),
    ).toBeInTheDocument();
    expect(await screen.findByText("Meja 1")).toBeInTheDocument();
    expect(screen.queryByLabelText("Status Meja 1")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Hanya owner atau admin yang dapat mengubah status meja/),
    ).toBeInTheDocument();
  });
});
