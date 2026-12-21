import type {
  AuthUser,
  DiningTable,
  Guide,
  GuidePage,
  Page,
  Product,
  Sale,
  SaleDetail,
  Shift,
  SOPCreateSourceResult,
  SOPDraft,
  SOPSource,
  StaffRole,
  Summary,
  TableStatus,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api/v1";
const TOKEN_KEY = "pos.token";
const USER_KEY = "pos.user";

// Token stays in memory only; localStorage keys are legacy and always cleared.
let sessionToken: string | null = null;
let sessionUser: AuthUser | null = null;
let sessionGeneration = 0;

function purgeLegacyStorage(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // Storage can be unavailable; the in-memory session still works.
  }
}

purgeLegacyStorage();

export const SESSION_EXPIRED_EVENT = "pos:session-expired";

export type ApiFieldError = { field: string; message: string };

type Envelope<T> = {
  success: boolean;
  message: string;
  data: T;
  errors: ApiFieldError[] | null;
};

export class ApiError extends Error {
  status: number;
  fields: ApiFieldError[];

  constructor(message: string, status: number, fields: ApiFieldError[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }
}

export function getToken(): string | null {
  purgeLegacyStorage();
  return sessionToken;
}

export function getStoredUser(): AuthUser | null {
  purgeLegacyStorage();
  return sessionUser;
}

export function storeSession(token: string, user: AuthUser): void {
  purgeLegacyStorage();
  sessionGeneration += 1;
  sessionToken = token;
  sessionUser = user;
}

export function clearSession(): void {
  sessionGeneration += 1;
  sessionToken = null;
  sessionUser = null;
  purgeLegacyStorage();
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  timeoutMs?: number;
  token?: string;
  suppressSessionExpiry?: boolean;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const token = options.token !== undefined ? options.token : getToken();
  const generation = sessionGeneration;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
      cache: "no-store",
    });
  } catch (error) {
    const message =
      error instanceof DOMException && error.name === "AbortError"
        ? "Server terlalu lama merespons. Coba lagi."
        : "Tidak bisa menghubungi server. Periksa koneksi lalu coba lagi.";
    throw new ApiError(message, 0);
  } finally {
    window.clearTimeout(timeout);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  let payload: Envelope<T> | null = null;
  try {
    payload = (await response.json()) as Envelope<T>;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || !payload.success) {
    const expiredCurrentSession =
      response.status === 401 &&
      Boolean(token) &&
      !options.suppressSessionExpiry &&
      token === getToken() &&
      generation === sessionGeneration;
    if (expiredCurrentSession) {
      clearSession();
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(
      payload?.message ?? "Permintaan gagal diproses.",
      response.status,
      payload?.errors ?? [],
    );
  }

  return payload.data;
}

export function login(email: string, password: string) {
  return request<{ token: string; user: AuthUser }>("/auth/login", {
    method: "POST",
    body: { email, password },
  });
}

export async function logoutRequest(token: string): Promise<void> {
  try {
    await request<unknown>("/auth/logout", {
      method: "POST",
      token,
      suppressSessionExpiry: true,
    });
  } catch (error) {
    // A 401 means the token was already expired or revoked on the server.
    if (error instanceof ApiError && error.status === 401) {
      return;
    }
    throw error;
  }
}

export function fetchProducts() {
  return request<Page<Product>>("/products?limit=100&is_active=true");
}

export function fetchTables() {
  return request<DiningTable[]>("/tables");
}

export function updateTableStatus(id: number, status: TableStatus) {
  return request<DiningTable>(`/tables/${id}/status`, {
    method: "PATCH",
    body: { status },
  });
}

export function fetchSales(limit = 10) {
  return request<Page<Sale>>(`/sales?limit=${limit}`);
}

export function fetchSale(id: number) {
  return request<SaleDetail>(`/sales/${id}`);
}

export function fetchSummary(days = 7) {
  return request<Summary>(`/reports/summary?days=${days}`);
}

export type CheckoutLine = { productId: number; quantity: number; note: string };

export function checkout(input: {
  tableLabel: string;
  paid: number;
  items: CheckoutLine[];
}) {
  return request<Sale>("/sales", {
    method: "POST",
    body: {
      table_label: input.tableLabel,
      paid_amount: input.paid,
      items: input.items.map((line) => ({
        product_id: line.productId,
        quantity: line.quantity,
        note: line.note,
      })),
    },
  });
}

export function fetchGuide(page: GuidePage) {
  return request<Guide>(`/guides?page=${page}`);
}

export function openShift() {
  return request<Shift>("/shifts/open", {
    method: "POST",
    body: { confirm: true },
  });
}

export function fetchCurrentShift() {
  return request<Shift>("/shifts/current");
}

export function previewShift(id: number, countedCash: string) {
  return request<Shift>(`/shifts/${id}/preview`, {
    method: "POST",
    body: { counted_cash: countedCash },
  });
}

export function closeShift(
  id: number,
  input: { revision: number; countedCash: string },
) {
  return request<Shift>(`/shifts/${id}/close`, {
    method: "POST",
    body: {
      revision: input.revision,
      counted_cash: input.countedCash,
      confirm: true,
    },
  });
}

export function fetchSopSources() {
  return request<SOPSource[]>("/sop/sources");
}

export function createSopSource(input: {
  text: string;
  redact: string[];
  sopOnly: boolean;
}) {
  return request<SOPCreateSourceResult>("/sop/sources", {
    method: "POST",
    body: { text: input.text, redact: input.redact, sop_only: input.sopOnly },
  });
}

export function fetchSopDrafts() {
  return request<SOPDraft[]>("/sop/drafts");
}

export function fetchSopDraft(id: number) {
  return request<SOPDraft>(`/sop/drafts/${id}`);
}

export function createSopPreview(input: {
  page: GuidePage;
  role: StaffRole;
  sourceIds: number[];
}) {
  return request<SOPDraft>("/sop/drafts", {
    method: "POST",
    body: { page: input.page, role: input.role, source_ids: input.sourceIds },
  });
}

export function generateSopDraft(
  id: number,
  input: {
    revision: number;
    reviewedPayload: string;
    confirmSend: boolean;
    sopOnly: boolean;
  },
) {
  return request<SOPDraft>(`/sop/drafts/${id}/generate`, {
    method: "POST",
    body: {
      revision: input.revision,
      reviewed_payload: input.reviewedPayload,
      confirm_send: input.confirmSend,
      sop_only: input.sopOnly,
    },
    // Satu request provider dengan batas 90 detik di server; tanpa retry.
    timeoutMs: 120000,
  });
}

export function editSopDraft(id: number, input: { revision: number; body: string }) {
  return request<SOPDraft>(`/sop/drafts/${id}`, {
    method: "PUT",
    body: { revision: input.revision, body: input.body },
  });
}

export function rejectSopDraft(id: number, input: { revision: number; confirm: boolean }) {
  return request<SOPDraft>(`/sop/drafts/${id}/reject`, {
    method: "POST",
    body: { revision: input.revision, confirm: input.confirm },
  });
}

export function publishSopDraft(id: number, input: { revision: number; confirm: boolean }) {
  return request<Guide>(`/sop/drafts/${id}/publish`, {
    method: "POST",
    body: { revision: input.revision, confirm: input.confirm },
  });
}

export function roleLabel(role: string): string {
  if (role === "owner") return "Owner";
  if (role === "admin") return "Admin";
  if (role === "cashier") return "Kasir";
  return role;
}

export function isOwnerOrAdmin(role: string | undefined): boolean {
  return role === "owner" || role === "admin";
}

export function canManageRole(role: string | undefined): role is StaffRole {
  return role === "owner" || role === "admin" || role === "cashier";
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const detail = error.fields.map((field) => field.message).filter(Boolean).join(" ");
    return detail ? `${error.message}: ${detail}` : error.message;
  }
  return fallback;
}
