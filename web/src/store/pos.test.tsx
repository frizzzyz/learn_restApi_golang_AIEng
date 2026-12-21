import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PosProvider, usePos } from "./pos";
import { TopBar } from "../components/layout";
import { LoginPage } from "../pages/login";
import {
  SESSION_EXPIRED_EVENT,
  getToken,
  storeSession,
} from "../lib/api";
import type {
  AuthUser,
  DiningTable,
  Product,
  Shift,
} from "../lib/types";
import {
  apiFail,
  apiOk,
  createFetchMock,
  emptyCatalogPage,
  response,
  seedSession,
  type MockRequest,
} from "../test/mock-api";

function Wrapper({ children }: { children: ReactNode }) {
  return <PosProvider>{children}</PosProvider>;
}

function makeProduct(id: number, name: string): Product {
  return {
    id,
    category: { id: 1, name: "Kopi" },
    name,
    sku: `SKU-${id}`,
    price: "10000.00",
    is_active: true,
  };
}

function makeTable(id: number, name: string): DiningTable {
  return {
    id,
    name,
    capacity: 4,
    status: "available",
    updated_at: "2026-12-21T08:00:00Z",
  };
}

function makeShift(id: number): Shift {
  return {
    id,
    user_id: 1,
    revision: 1,
    opened_at: "2026-12-21T08:00:00Z",
    closed_at: null,
    transaction_count: 0,
    cash_total: "0.00",
    counted_cash: "0.00",
    difference: "0.00",
  };
}

function pageWith(product: Product) {
  return {
    ...emptyCatalogPage,
    items: [product],
    meta: { ...emptyCatalogPage.meta, total: 1 },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const userA: AuthUser = {
  id: 1,
  name: "Kasir Lama",
  email: "lama@kopisenja.test",
  role: "cashier",
};

const userB: AuthUser = {
  id: 2,
  name: "Kasir Baru",
  email: "baru@kopisenja.test",
  role: "cashier",
};

function baseRoutes(req: MockRequest) {
  if (req.method === "GET" && req.path.startsWith("/products")) {
    return apiOk(emptyCatalogPage);
  }
  if (req.method === "GET" && req.path === "/tables") return apiOk([]);
  if (req.method === "GET" && req.path === "/shifts/current") {
    return apiFail(404, "tidak ada shift terbuka");
  }
  return undefined;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("sesi PosProvider", () => {
  it("login menyimpan sesi hanya di memori dan memakai Bearer untuk permintaan berikutnya", async () => {
    const calls: MockRequest[] = [];
    const fetchMock = createFetchMock((req) => {
      calls.push(req);
      if (req.method === "POST" && req.path === "/auth/login") {
        return apiOk({ token: "tok-login", user: userB });
      }
      return baseRoutes(req);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => usePos(), { wrapper: Wrapper });
    expect(result.current.token).toBeNull();

    await act(async () => {
      await result.current.login("baru@kopisenja.test", "rahasia");
    });

    expect(result.current.token).toBe("tok-login");
    expect(result.current.user).toEqual(userB);
    expect(getToken()).toBe("tok-login");
    expect(localStorage.getItem("pos.token")).toBeNull();
    expect(localStorage.getItem("pos.user")).toBeNull();
    expect(calls.find((call) => call.path === "/auth/login")).toMatchObject({
      method: "POST",
      body: { email: "baru@kopisenja.test", password: "rahasia" },
    });

    await waitFor(() => {
      for (const path of [
        "/products?limit=100&is_active=true",
        "/tables",
        "/shifts/current",
      ]) {
        expect(
          calls.find((call) => call.path === path)?.headers.Authorization,
        ).toBe("Bearer tok-login");
      }
    });
  });

  async function expectLogoutSuccess(logoutResponse: () => Response) {
    const calls: MockRequest[] = [];
    const fetchMock = createFetchMock((req) => {
      calls.push(req);
      if (req.method === "POST" && req.path === "/auth/logout") {
        return logoutResponse();
      }
      if (req.method === "GET" && req.path.startsWith("/products")) {
        return apiOk(pageWith(makeProduct(1, "Produk Lama")));
      }
      if (req.method === "GET" && req.path === "/tables") {
        return apiOk([makeTable(1, "Meja Lama")]);
      }
      return baseRoutes(req);
    });
    seedSession("cashier");
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => usePos(), { wrapper: Wrapper });
    await waitFor(() => {
      expect(result.current.products).toHaveLength(1);
      expect(result.current.tables).toHaveLength(1);
      expect(result.current.shiftLoaded).toBe(true);
    });

    await act(async () => {
      await result.current.logout();
    });

    expect(calls.find((call) => call.path === "/auth/logout")).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer token-uji" },
    });
    expect(result.current.token).toBeNull();
    expect(result.current.user).toBeNull();
    expect(result.current.products).toEqual([]);
    expect(result.current.tables).toEqual([]);
    expect(result.current.currentShift).toBeNull();
    expect(result.current.authNotice).toBeNull();
    expect(getToken()).toBeNull();
    expect(localStorage.getItem("pos.token")).toBeNull();
    expect(localStorage.getItem("pos.user")).toBeNull();
  }

  it("logout dengan envelope 200 mencabut token di server lalu membersihkan sesi lokal", async () => {
    await expectLogoutSuccess(() => apiOk(null));
  });

  it("logout dengan 204 tanpa body diperlakukan berhasil", async () => {
    await expectLogoutSuccess(() => response(204, null));
  });

  it("logout gagal jaringan tetap membersihkan sesi lokal dan menampilkan peringatan jujur di halaman masuk", async () => {
    const calls: MockRequest[] = [];
    const fetchMock = createFetchMock((req) => {
      calls.push(req);
      if (req.method === "POST" && req.path === "/auth/logout") {
        return Promise.reject(new TypeError("network down"));
      }
      return baseRoutes(req);
    });
    seedSession("cashier");
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(
      <PosProvider>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route
              path="/"
              element={
                <>
                  <TopBar page="beranda" />
                  <div>Konten beranda</div>
                </>
              }
            />
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>
      </PosProvider>,
    );

    expect(await screen.findByText("Kasir Uji")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Keluar ke halaman masuk" }),
    );

    expect(
      await screen.findByRole("heading", { name: "Masuk" }),
    ).toBeInTheDocument();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Sesi lokal sudah dihapus/);
    expect(alert).toHaveTextContent(/Token mungkin masih berlaku/);
    expect(screen.queryByText("Konten beranda")).not.toBeInTheDocument();
    expect(calls.find((call) => call.path === "/auth/logout")).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer token-uji" },
    });
    expect(getToken()).toBeNull();
    expect(localStorage.getItem("pos.token")).toBeNull();
  });

  it("respons tertunda sesi lama tidak menimpa data sesi baru", async () => {
    const productA = deferred<Response>();
    const tablesA = deferred<Response>();
    const shiftA = deferred<Response>();
    const productB = makeProduct(2, "Produk Baru");
    const tableB = makeTable(2, "Meja Baru");
    const shiftB = makeShift(20);
    const calls: MockRequest[] = [];

    const fetchMock = createFetchMock((req) => {
      calls.push(req);
      const auth = req.headers.Authorization;
      if (req.method === "POST" && req.path === "/auth/logout") {
        return apiOk(null);
      }
      if (req.method === "POST" && req.path === "/auth/login") {
        return apiOk({ token: "tok-b", user: userB });
      }
      if (req.method === "GET" && req.path.startsWith("/products")) {
        return auth === "Bearer tok-a"
          ? productA.promise
          : apiOk(pageWith(productB));
      }
      if (req.method === "GET" && req.path === "/tables") {
        return auth === "Bearer tok-a" ? tablesA.promise : apiOk([tableB]);
      }
      if (req.method === "GET" && req.path === "/shifts/current") {
        return auth === "Bearer tok-a" ? shiftA.promise : apiOk(shiftB);
      }
      return undefined;
    });
    storeSession("tok-a", userA);
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => usePos(), { wrapper: Wrapper });
    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.headers.Authorization === "Bearer tok-a" &&
            call.path.startsWith("/products"),
        ),
      ).toBe(true);
      expect(
        calls.some(
          (call) =>
            call.headers.Authorization === "Bearer tok-a" &&
            call.path === "/tables",
        ),
      ).toBe(true);
      expect(
        calls.some(
          (call) =>
            call.headers.Authorization === "Bearer tok-a" &&
            call.path === "/shifts/current",
        ),
      ).toBe(true);
    });

    await act(async () => {
      await result.current.logout();
    });
    await act(async () => {
      await result.current.login("baru@kopisenja.test", "rahasia");
    });

    await waitFor(() => {
      expect(result.current.token).toBe("tok-b");
      expect(result.current.products).toEqual([productB]);
      expect(result.current.tables).toEqual([tableB]);
      expect(result.current.currentShift).toEqual(shiftB);
      expect(result.current.shiftLoaded).toBe(true);
    });

    await act(async () => {
      productA.resolve(apiOk(pageWith(makeProduct(1, "Produk Lama"))));
      tablesA.resolve(apiOk([makeTable(1, "Meja Lama")]));
      shiftA.resolve(apiOk(makeShift(10)));
      await Promise.all([productA.promise, tablesA.promise, shiftA.promise]);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.token).toBe("tok-b");
    expect(result.current.user).toEqual(userB);
    expect(result.current.products).toEqual([productB]);
    expect(result.current.tables).toEqual([tableB]);
    expect(result.current.currentShift).toEqual(shiftB);
    expect(result.current.catalogLoading).toBe(false);
    expect(result.current.tablesLoading).toBe(false);
    expect(result.current.shiftLoading).toBe(false);
  });

  it("401 tertunda dari sesi lama tidak mengakhiri sesi baru", async () => {
    const productA = deferred<Response>();
    const productB = makeProduct(2, "Produk Baru");
    const tableB = makeTable(2, "Meja Baru");
    const calls: MockRequest[] = [];
    const fetchMock = createFetchMock((req) => {
      calls.push(req);
      const auth = req.headers.Authorization;
      if (req.method === "POST" && req.path === "/auth/logout") {
        return apiOk(null);
      }
      if (req.method === "POST" && req.path === "/auth/login") {
        return apiOk({ token: "tok-b", user: userB });
      }
      if (req.method === "GET" && req.path.startsWith("/products")) {
        return auth === "Bearer tok-a"
          ? productA.promise
          : apiOk(pageWith(productB));
      }
      if (req.method === "GET" && req.path === "/tables") {
        return auth === "Bearer tok-a" ? apiOk([]) : apiOk([tableB]);
      }
      if (req.method === "GET" && req.path === "/shifts/current") {
        return apiFail(404, "tidak ada shift terbuka");
      }
      return undefined;
    });
    storeSession("tok-a", userA);
    vi.stubGlobal("fetch", fetchMock);
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);

    const { result } = renderHook(() => usePos(), { wrapper: Wrapper });
    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.headers.Authorization === "Bearer tok-a" &&
            call.path.startsWith("/products"),
        ),
      ).toBe(true);
    });

    await act(async () => {
      await result.current.logout();
    });
    await act(async () => {
      await result.current.login("baru@kopisenja.test", "rahasia");
    });
    await waitFor(() => {
      expect(result.current.token).toBe("tok-b");
      expect(result.current.products).toEqual([productB]);
      expect(result.current.tables).toEqual([tableB]);
    });

    listener.mockClear();
    await act(async () => {
      productA.resolve(
        response(401, {
          success: false,
          message: "token lama dicabut",
          data: null,
          errors: [],
        }),
      );
      await productA.promise;
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(listener).not.toHaveBeenCalled();
    expect(result.current.token).toBe("tok-b");
    expect(result.current.user).toEqual(userB);
    expect(getToken()).toBe("tok-b");
    expect(result.current.products).toEqual([productB]);
    expect(result.current.tables).toEqual([tableB]);
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
  });
});
