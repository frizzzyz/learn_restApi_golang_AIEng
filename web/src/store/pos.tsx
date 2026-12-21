import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  checkout,
  clearSession,
  fetchCurrentShift,
  fetchProducts,
  fetchTables,
  getStoredUser,
  getToken,
  login as loginRequest,
  logoutRequest,
  openShift,
  SESSION_EXPIRED_EVENT,
  storeSession,
  updateTableStatus,
} from "../lib/api";
import type {
  AuthUser,
  CategoryRef,
  DiningTable,
  Product,
  Sale,
  Shift,
  TableStatus,
} from "../lib/types";

export type CartLine = {
  productId: number;
  qty: number;
  note: string;
};

export type ShiftLoadResult =
  | { ok: true; shift: Shift | null }
  | { ok: false; error: string };

type PosContextValue = {
  token: string | null;
  user: AuthUser | null;
  products: Product[];
  categories: CategoryRef[];
  catalogLoading: boolean;
  catalogError: string | null;
  authNotice: string | null;
  tables: DiningTable[];
  tablesLoading: boolean;
  tablesError: string | null;
  currentShift: Shift | null;
  shiftLoading: boolean;
  shiftLoaded: boolean;
  shiftError: string | null;
  cart: CartLine[];
  itemCount: number;
  subtotal: number;
  tableId: number | null;
  lastReceipt: Sale | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  reloadCatalog: () => Promise<void>;
  reloadTables: () => Promise<void>;
  reloadShift: () => Promise<ShiftLoadResult>;
  openCurrentShift: () => Promise<Shift>;
  clearCurrentShift: () => void;
  findProduct: (id: number) => Product | undefined;
  findTable: (id: number) => DiningTable | undefined;
  addItem: (productId: number) => void;
  setQty: (productId: number, qty: number) => void;
  setNote: (productId: number, note: string) => void;
  removeItem: (productId: number) => void;
  clearCart: () => void;
  setTableId: (tableId: number | null) => void;
  setTableStatus: (tableId: number, status: TableStatus) => Promise<void>;
  pay: (paid: number) => Promise<Sale>;
};

const PosContext = createContext<PosContextValue | null>(null);

export function PosProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => getToken());
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [currentShift, setCurrentShift] = useState<Shift | null>(null);
  const [shiftLoading, setShiftLoading] = useState(false);
  const [shiftLoaded, setShiftLoaded] = useState(false);
  const [shiftError, setShiftError] = useState<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [tableId, setTableId] = useState<number | null>(null);
  const [lastReceipt, setLastReceipt] = useState<Sale | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const shiftRequestId = useRef(0);
  const sessionEpoch = useRef(0);

  const resetSessionData = useCallback(() => {
    setProducts([]);
    setCatalogLoading(false);
    setCatalogError(null);
    setTables([]);
    setTablesLoading(false);
    setTablesError(null);
    setCurrentShift(null);
    setShiftLoading(false);
    setShiftLoaded(false);
    setShiftError(null);
    setCart([]);
    setTableId(null);
    setLastReceipt(null);
  }, []);

  const clearLocalSessionState = useCallback(() => {
    sessionEpoch.current += 1;
    shiftRequestId.current += 1;
    clearSession();
    setToken(null);
    setUser(null);
    resetSessionData();
    setAuthNotice(null);
  }, [resetSessionData]);

  const logout = useCallback(async () => {
    const requestToken = getToken();
    clearLocalSessionState();
    const loggedOutEpoch = sessionEpoch.current;
    if (!requestToken) {
      return;
    }
    try {
      await logoutRequest(requestToken);
    } catch (error) {
      if (sessionEpoch.current !== loggedOutEpoch || getToken() !== null) {
        return;
      }
      const detail =
        error instanceof ApiError
          ? error.message
          : "Permintaan keluar ke server gagal.";
      setAuthNotice(
        `Sesi lokal sudah dihapus, tetapi ${detail} Token mungkin masih berlaku di server sampai kedaluwarsa.`,
      );
    }
  }, [clearLocalSessionState]);

  useEffect(() => {
    window.addEventListener(SESSION_EXPIRED_EVENT, clearLocalSessionState);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, clearLocalSessionState);
  }, [clearLocalSessionState]);

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await loginRequest(email, password);
      sessionEpoch.current += 1;
      shiftRequestId.current += 1;
      storeSession(session.token, session.user);
      resetSessionData();
      setAuthNotice(null);
      setToken(session.token);
      setUser(session.user);
    },
    [resetSessionData],
  );

  const reloadCatalog = useCallback(async () => {
    const requestToken = getToken();
    if (!requestToken) {
      return;
    }
    const epoch = sessionEpoch.current;
    const isCurrent = () =>
      sessionEpoch.current === epoch && getToken() === requestToken;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const page = await fetchProducts();
      if (!isCurrent()) {
        return;
      }
      setProducts(page.items);
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        clearLocalSessionState();
        return;
      }
      setCatalogError(
        error instanceof ApiError ? error.message : "Katalog gagal dimuat.",
      );
    } finally {
      if (isCurrent()) {
        setCatalogLoading(false);
      }
    }
  }, [clearLocalSessionState]);

  const reloadTables = useCallback(async () => {
    const requestToken = getToken();
    if (!requestToken) {
      return;
    }
    const epoch = sessionEpoch.current;
    const isCurrent = () =>
      sessionEpoch.current === epoch && getToken() === requestToken;
    setTablesLoading(true);
    setTablesError(null);
    try {
      const tables = await fetchTables();
      if (!isCurrent()) {
        return;
      }
      setTables(tables);
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        clearLocalSessionState();
        return;
      }
      setTablesError(
        error instanceof ApiError ? error.message : "Daftar meja gagal dimuat.",
      );
    } finally {
      if (isCurrent()) {
        setTablesLoading(false);
      }
    }
  }, [clearLocalSessionState]);

  const reloadShift = useCallback(async (): Promise<ShiftLoadResult> => {
    const requestToken = getToken();
    if (!requestToken) {
      return { ok: true, shift: null };
    }
    const epoch = sessionEpoch.current;
    const isCurrent = () =>
      sessionEpoch.current === epoch && getToken() === requestToken;
    const requestId = ++shiftRequestId.current;
    setShiftLoading(true);
    setShiftError(null);
    try {
      const shift = await fetchCurrentShift();
      if (isCurrent() && requestId === shiftRequestId.current) {
        setCurrentShift(shift);
        setShiftLoaded(true);
      }
      return { ok: true, shift };
    } catch (error) {
      if (!isCurrent()) {
        return { ok: false, error: "Sesi berakhir. Silakan masuk lagi." };
      }
      if (error instanceof ApiError && error.status === 401) {
        clearLocalSessionState();
        return { ok: false, error: "Sesi berakhir. Silakan masuk lagi." };
      }
      if (error instanceof ApiError && error.status === 404) {
        if (requestId === shiftRequestId.current) {
          setCurrentShift(null);
          setShiftLoaded(true);
        }
        return { ok: true, shift: null };
      }
      const message =
        error instanceof ApiError ? error.message : "Status shift gagal dimuat.";
      if (requestId === shiftRequestId.current) {
        setShiftError(message);
      }
      return { ok: false, error: message };
    } finally {
      if (isCurrent() && requestId === shiftRequestId.current) {
        setShiftLoading(false);
      }
    }
  }, [clearLocalSessionState]);

  const openCurrentShift = useCallback(async (): Promise<Shift> => {
    const requestToken = getToken();
    const epoch = sessionEpoch.current;
    const shift = await openShift();
    if (sessionEpoch.current !== epoch || getToken() !== requestToken) {
      return shift;
    }
    shiftRequestId.current += 1;
    setCurrentShift(shift);
    setShiftLoaded(true);
    setShiftError(null);
    setShiftLoading(false);
    return shift;
  }, []);

  const clearCurrentShift = useCallback(() => {
    shiftRequestId.current += 1;
    setCurrentShift(null);
    setShiftLoaded(true);
    setShiftError(null);
    setShiftLoading(false);
  }, []);

  useEffect(() => {
    if (token) {
      void reloadCatalog();
      void reloadTables();
      void reloadShift();
    }
  }, [token, reloadCatalog, reloadTables, reloadShift]);

  const findProduct = useCallback(
    (id: number) => products.find((product) => product.id === id),
    [products],
  );

  const findTable = useCallback(
    (id: number) => tables.find((table) => table.id === id),
    [tables],
  );

  const addItem = useCallback((productId: number) => {
    setCart((current) => {
      const existing = current.find((line) => line.productId === productId);
      if (!existing) {
        return [...current, { productId, qty: 1, note: "" }];
      }
      return current.map((line) =>
        line.productId === productId ? { ...line, qty: line.qty + 1 } : line,
      );
    });
  }, []);

  const setQty = useCallback((productId: number, qty: number) => {
    setCart((current) => {
      if (qty < 1) {
        return current.filter((line) => line.productId !== productId);
      }
      return current.map((line) =>
        line.productId === productId ? { ...line, qty } : line,
      );
    });
  }, []);

  const setNote = useCallback((productId: number, note: string) => {
    setCart((current) =>
      current.map((line) =>
        line.productId === productId ? { ...line, note } : line,
      ),
    );
  }, []);

  const removeItem = useCallback((productId: number) => {
    setCart((current) => current.filter((line) => line.productId !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    setTableId(null);
  }, []);

  const setTableStatus = useCallback(
    async (id: number, status: TableStatus) => {
      const requestToken = getToken();
      const epoch = sessionEpoch.current;
      try {
        const updated = await updateTableStatus(id, status);
        if (sessionEpoch.current !== epoch || getToken() !== requestToken) {
          return;
        }
        setTables((current) =>
          current.map((table) => (table.id === id ? updated : table)),
        );
        setTableId((current) =>
          current === id && updated.status !== "available" ? null : current,
        );
        setTablesError(null);
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.status === 401 &&
          sessionEpoch.current === epoch &&
          getToken() === requestToken
        ) {
          clearLocalSessionState();
        }
        throw error;
      }
    },
    [clearLocalSessionState],
  );

  const categories = useMemo(() => {
    const seen = new Map<number, CategoryRef>();
    for (const product of products) {
      if (!seen.has(product.category.id)) {
        seen.set(product.category.id, product.category);
      }
    }
    return [...seen.values()].sort((a, b) => a.id - b.id);
  }, [products]);

  const subtotal = useMemo(
    () =>
      cart.reduce((sum, line) => {
        const product = findProduct(line.productId);
        return sum + (product ? Number(product.price) * line.qty : 0);
      }, 0),
    [cart, findProduct],
  );

  const itemCount = useMemo(
    () => cart.reduce((sum, line) => sum + line.qty, 0),
    [cart],
  );

  const pay = useCallback(
    async (paid: number): Promise<Sale> => {
      if (!currentShift) {
        throw new ApiError("Buka shift terlebih dahulu sebelum checkout.", 409);
      }
      const requestToken = getToken();
      const epoch = sessionEpoch.current;
      const tableLabel = tableId ? findTable(tableId)?.name ?? "" : "";
      try {
        const sale = await checkout({
          tableLabel,
          paid,
          items: cart.map((line) => ({
            productId: line.productId,
            quantity: line.qty,
            note: line.note.trim(),
          })),
        });
        if (sessionEpoch.current !== epoch || getToken() !== requestToken) {
          return sale;
        }
        setLastReceipt(sale);
        setCart([]);
        setTableId(null);
        void reloadShift();
        return sale;
      } catch (error) {
        if (
          sessionEpoch.current === epoch &&
          getToken() === requestToken &&
          error instanceof ApiError &&
          error.status === 409
        ) {
          void reloadShift();
        }
        throw error;
      }
    },
    [cart, tableId, findTable, currentShift, reloadShift],
  );

  const value: PosContextValue = {
    token,
    user,
    products,
    categories,
    catalogLoading,
    catalogError,
    authNotice,
    tables,
    tablesLoading,
    tablesError,
    currentShift,
    shiftLoading,
    shiftLoaded,
    shiftError,
    cart,
    itemCount,
    subtotal,
    tableId,
    lastReceipt,
    login,
    logout,
    reloadCatalog,
    reloadTables,
    reloadShift,
    openCurrentShift,
    clearCurrentShift,
    findProduct,
    findTable,
    addItem,
    setQty,
    setNote,
    removeItem,
    clearCart,
    setTableId,
    setTableStatus,
    pay,
  };

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
}

export function usePos(): PosContextValue {
  const context = useContext(PosContext);
  if (!context) {
    throw new Error("usePos harus dipakai di dalam PosProvider");
  }
  return context;
}
