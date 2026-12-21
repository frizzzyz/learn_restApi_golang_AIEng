import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { OrderPage } from "../pages/order";
import { PaymentPage } from "../pages/payment";
import { PosProvider } from "../store/pos";
import type { Product, Shift } from "../lib/types";
import {
  apiFail,
  apiOk,
  createFetchMock,
  emptyCatalogPage,
  emptySalesPage,
  seedSession,
} from "../test/mock-api";

const product: Product = {
  id: 1,
  category: { id: 1, name: "Kopi" },
  name: "Kopi Susu",
  sku: "KS-01",
  price: "15000.00",
  is_active: true,
};

const activeShift: Shift = {
  id: 7,
  user_id: 1,
  revision: 1,
  opened_at: "2026-12-21T08:00:00Z",
  closed_at: null,
  transaction_count: 0,
  cash_total: "0.00",
  counted_cash: "0.00",
  difference: "0.00",
};

beforeEach(() => {
  localStorage.clear();
  seedSession("cashier");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PaymentPage", () => {
  it("menampilkan kekurangan/kembalian, mensyaratkan shift dan konfirmasi manual, lalu checkout tanpa mengubah meja", async () => {
    const user = userEvent.setup();
    const state: { shift: Shift | null } = { shift: null };
    const checkoutBodies: unknown[] = [];
    let tablePatchCount = 0;

    const fetchMock = createFetchMock((req) => {
      if (req.method === "GET" && req.path.startsWith("/products")) {
        return apiOk({ ...emptyCatalogPage, items: [product], meta: { ...emptyCatalogPage.meta, total: 1 } });
      }
      if (req.method === "GET" && req.path === "/tables") return apiOk([]);
      if (req.method === "GET" && req.path === "/sales") return apiOk(emptySalesPage);
      if (req.method === "GET" && req.path === "/shifts/current") {
        return state.shift ? apiOk(state.shift) : apiFail(404, "tidak ada shift terbuka");
      }
      if (req.method === "POST" && req.path === "/shifts/open") {
        state.shift = activeShift;
        return apiOk(activeShift, 201);
      }
      if (req.method === "GET" && req.path === "/guides?page=payment") {
        return apiOk({
          page: "payment",
          role: "cashier",
          body: "Panduan pembayaran terbit.",
          version: 2,
          draft_id: 4,
        });
      }
      if (req.method === "POST" && req.path === "/sales") {
        checkoutBodies.push(req.body);
        return apiOk(
          {
            id: 33,
            shift_id: 7,
            invoice_number: "INV-0033",
            cashier: { id: 1, name: "Kasir Uji" },
            table_label: "",
            status: "paid",
            total: "15000.00",
            item_count: 1,
            created_at: "2026-12-21T09:10:00Z",
          },
          201,
        );
      }
      if (req.method === "PATCH" && req.path.startsWith("/tables/")) {
        tablePatchCount += 1;
        return apiFail(500, "tidak seharusnya dipanggil");
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <PosProvider>
        <MemoryRouter initialEntries={["/order"]}>
          <Routes>
            <Route path="/order" element={<OrderPage />} />
            <Route path="/payment" element={<PaymentPage />} />
            <Route path="/receipt" element={<div>Halaman struk</div>} />
            <Route path="*" element={<div>Halaman lain</div>} />
          </Routes>
        </MemoryRouter>
      </PosProvider>,
    );

    await user.click(await screen.findByRole("button", { name: "Tambah Kopi Susu" }));
    await user.click(await screen.findByRole("link", { name: "Lanjut bayar" }));

    expect(await screen.findByText(/Belum ada shift terbuka/)).toBeInTheDocument();
    expect(await screen.findByText("Panduan pembayaran terbit.")).toBeInTheDocument();

    const cashInput = screen.getByLabelText("Uang diterima");
    await user.type(cashInput, "10000");
    expect(screen.getByText("Kekurangan").closest(".change")).toHaveTextContent(/Rp\s?5\.000/);
    const payButton = screen.getByRole("button", { name: /^Bayar Rp\s?15\.000$/ });
    expect(payButton).toBeDisabled();

    await user.clear(cashInput);
    await user.type(cashInput, "20000");
    expect(screen.queryByText("Kekurangan")).not.toBeInTheDocument();
    expect(screen.getByText("Kembalian").closest(".change")).toHaveTextContent(/Rp\s?5\.000/);
    expect(payButton).toBeDisabled();

    // Konfirmasi manual pembayaran dan buka shift eksplisit.
    await user.click(screen.getByRole("checkbox", { name: /Saya sudah memeriksa pesanan/ }));
    expect(payButton).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Saya ingin membuka shift baru/ }));
    await user.click(screen.getByRole("button", { name: "Buka shift" }));
    expect(await screen.findByText(/Shift aktif #7/)).toBeInTheDocument();

    // Konfirmasi pembayaran direset setelah shift baru/berubah dan wajib dicentang lagi.
    const confirmCheckbox = screen.getByRole("checkbox", { name: /Saya sudah memeriksa pesanan/ });
    expect(confirmCheckbox).not.toBeChecked();
    expect(payButton).toBeDisabled();
    await user.click(confirmCheckbox);
    expect(payButton).toBeEnabled();
    await user.click(payButton);

    expect(await screen.findByText("Halaman struk")).toBeInTheDocument();
    expect(checkoutBodies).toEqual([
      {
        table_label: "",
        paid_amount: 20000,
        items: [{ product_id: 1, quantity: 1, note: "" }],
      },
    ]);
    await waitFor(() => expect(checkoutBodies).toHaveLength(1));
    expect(tablePatchCount).toBe(0);
  });

  it("checkout 409 karena shift sudah ditutup memuat ulang status dan mewajibkan buka shift lagi tanpa retry", async () => {
    const user = userEvent.setup();
    const state: { shift: Shift | null } = { shift: activeShift };
    const checkoutBodies: unknown[] = [];

    const fetchMock = createFetchMock((req) => {
      if (req.method === "GET" && req.path.startsWith("/products")) {
        return apiOk({ ...emptyCatalogPage, items: [product], meta: { ...emptyCatalogPage.meta, total: 1 } });
      }
      if (req.method === "GET" && req.path === "/tables") return apiOk([]);
      if (req.method === "GET" && req.path === "/guides?page=payment") {
        return apiOk({
          page: "payment",
          role: "cashier",
          body: "Panduan pembayaran.",
          version: 1,
          draft_id: null,
        });
      }
      if (req.method === "GET" && req.path === "/shifts/current") {
        return state.shift ? apiOk(state.shift) : apiFail(404, "tidak ada shift terbuka");
      }
      if (req.method === "POST" && req.path === "/sales") {
        checkoutBodies.push(req.body);
        // Shift ditutup di tab/perangkat lain sebelum checkout tiba di server.
        state.shift = null;
        return apiFail(409, "buka shift sebelum checkout");
      }
      return undefined;
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <PosProvider>
        <MemoryRouter initialEntries={["/order"]}>
          <Routes>
            <Route path="/order" element={<OrderPage />} />
            <Route path="/payment" element={<PaymentPage />} />
            <Route path="*" element={<div>Halaman lain</div>} />
          </Routes>
        </MemoryRouter>
      </PosProvider>,
    );

    await user.click(await screen.findByRole("button", { name: "Tambah Kopi Susu" }));
    await user.click(await screen.findByRole("link", { name: "Lanjut bayar" }));
    expect(await screen.findByText(/Shift aktif #7/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Uang diterima"), "20000");
    const confirmBox = screen.getByRole("checkbox", { name: /Saya sudah memeriksa pesanan/ });
    await user.click(confirmBox);
    const payButton = screen.getByRole("button", { name: /^Bayar Rp\s?15\.000$/ });
    expect(payButton).toBeEnabled();
    await user.click(payButton);

    expect(await screen.findByText("buka shift sebelum checkout")).toBeInTheDocument();
    expect(await screen.findByText(/Belum ada shift terbuka/)).toBeInTheDocument();
    expect(payButton).toBeDisabled();
    expect(confirmBox).not.toBeChecked();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(checkoutBodies).toHaveLength(1);
  });
});
