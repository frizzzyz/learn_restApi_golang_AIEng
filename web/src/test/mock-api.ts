import { vi } from "vitest";
import type { AuthUser, StaffRole } from "../lib/types";
import { storeSession } from "../lib/api";

export type MockRequest = {
  url: string;
  path: string;
  method: string;
  body: any;
  headers: Record<string, string>;
};

export type MockHandler = (request: MockRequest) => Response | Promise<Response> | undefined;

export function response(status: number, payload: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as unknown as Response;
}

export function apiOk(data: unknown, status = 200): Response {
  return response(status, { success: true, message: "ok", data, errors: null });
}

export function apiFail(
  status: number,
  message: string,
  errors: { field: string; message: string }[] = [],
): Response {
  return response(status, { success: false, message, data: null, errors });
}

export function createFetchMock(handler: MockHandler) {
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    let body: unknown;
    if (typeof init?.body === "string") {
      body = JSON.parse(init.body);
    }
    const request: MockRequest = {
      url,
      path: url.replace("/api/v1", ""),
      method: init?.method ?? "GET",
      body,
      headers: { ...((init?.headers as Record<string, string> | undefined) ?? {}) },
    };
    let result: Response | Promise<Response> | undefined;
    try {
      result = handler(request);
    } catch (error) {
      return Promise.reject(error);
    }
    if (!result) {
      return Promise.resolve(apiFail(404, "endpoint mock tidak ditemukan"));
    }
    return Promise.resolve(result);
  });
}

export function seedSession(role: StaffRole = "cashier", token = "token-uji") {
  const user: AuthUser = {
    id: 1,
    name: role === "cashier" ? "Kasir Uji" : "Owner Uji",
    email: "uji@kopisenja.test",
    role,
  };
  storeSession(token, user);
  return user;
}

export const emptyCatalogPage = {
  items: [],
  meta: { page: 1, limit: 100, total: 0, total_pages: 0 },
};

export const emptySalesPage = {
  items: [],
  meta: { page: 1, limit: 10, total: 0, total_pages: 0 },
};
