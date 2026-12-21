import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  SESSION_EXPIRED_EVENT,
  clearSession,
  closeShift,
  createSopPreview,
  createSopSource,
  editSopDraft,
  fetchGuide,
  generateSopDraft,
  getStoredUser,
  getToken,
  login,
  logoutRequest,
  openShift,
  previewShift,
  publishSopDraft,
  rejectSopDraft,
  storeSession,
} from "./api";

const testUser = { id: 1, name: "Kasir", email: "k@x.test", role: "cashier" };

const fetchMock = vi.fn();

function ok(data: unknown, status = 200) {
  return Promise.resolve({
    ok: true,
    status,
    json: async () => ({ success: true, message: "ok", data, errors: null }),
  } as Response);
}

function fail(status: number, message: string, errors: { field: string; message: string }[] = []) {
  return Promise.resolve({
    ok: false,
    status,
    json: async () => ({ success: false, message, data: null, errors }),
  } as Response);
}

function lastCall() {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return {
    url,
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: init.body ? JSON.parse(init.body as string) : undefined,
  };
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("API client sesuai kontrak aktual", () => {
  it("meminta panduan dengan query halaman dan token login", async () => {
    storeSession("tok", { id: 1, name: "Kasir", email: "k@x.test", role: "cashier" });
    fetchMock.mockReturnValueOnce(
      ok({ page: "tables", role: "cashier", body: "Teks", version: 0, draft_id: null }),
    );
    const guide = await fetchGuide("tables");
    expect(guide.version).toBe(0);
    expect(lastCall()).toMatchObject({
      url: "/api/v1/guides?page=tables",
      method: "GET",
    });
    expect(lastCall().headers.Authorization).toBe("Bearer tok");
  });

  it("mengirim body buka, pratinjau, dan tutup shift", async () => {
    fetchMock.mockImplementation(() => ok({ id: 3 }));
    await openShift();
    expect(lastCall()).toMatchObject({
      url: "/api/v1/shifts/open",
      method: "POST",
      body: { confirm: true },
    });

    await previewShift(3, "100000.50");
    expect(lastCall()).toMatchObject({
      url: "/api/v1/shifts/3/preview",
      method: "POST",
      body: { counted_cash: "100000.50" },
    });

    await closeShift(3, { revision: 7, countedCash: "100000.50" });
    expect(lastCall()).toMatchObject({
      url: "/api/v1/shifts/3/close",
      method: "POST",
      body: { revision: 7, counted_cash: "100000.50", confirm: true },
    });
  });

  it("mengirim sumber, pratinjau, generate, edit, tolak, dan terbit sesuai field backend", async () => {
    fetchMock.mockImplementation(() => ok({}));
    await createSopSource({ text: "SOP", redact: ["Budi"], sopOnly: true });
    expect(lastCall()).toMatchObject({
      url: "/api/v1/sop/sources",
      method: "POST",
      body: { text: "SOP", redact: ["Budi"], sop_only: true },
    });

    await createSopPreview({ page: "payment", role: "cashier", sourceIds: [1, 2] });
    expect(lastCall()).toMatchObject({
      url: "/api/v1/sop/drafts",
      method: "POST",
      body: { page: "payment", role: "cashier", source_ids: [1, 2] },
    });

    const exactPayload = '{ "instructions": ["tetap"], "sources": ["SOP"] }';
    await generateSopDraft(9, {
      revision: 4,
      reviewedPayload: exactPayload,
      confirmSend: true,
      sopOnly: true,
    });
    expect(lastCall()).toMatchObject({
      url: "/api/v1/sop/drafts/9/generate",
      method: "POST",
      body: {
        revision: 4,
        reviewed_payload: exactPayload,
        confirm_send: true,
        sop_only: true,
      },
    });
    expect(typeof lastCall().body.reviewed_payload).toBe("string");

    await editSopDraft(9, { revision: 5, body: "Isi baru" });
    expect(lastCall()).toMatchObject({
      url: "/api/v1/sop/drafts/9",
      method: "PUT",
      body: { revision: 5, body: "Isi baru" },
    });

    await rejectSopDraft(9, { revision: 6, confirm: true });
    expect(lastCall()).toMatchObject({
      url: "/api/v1/sop/drafts/9/reject",
      method: "POST",
      body: { revision: 6, confirm: true },
    });

    await publishSopDraft(9, { revision: 7, confirm: true });
    expect(lastCall()).toMatchObject({
      url: "/api/v1/sop/drafts/9/publish",
      method: "POST",
      body: { revision: 7, confirm: true },
    });
  });

  it("melempar ApiError dengan status dan field error", async () => {
    fetchMock.mockReturnValueOnce(
      fail(409, "ringkasan berubah", [{ field: "revision", message: "stale" }]),
    );
    const error = await closeShift(1, { revision: 1, countedCash: "5" }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: "ringkasan berubah" });
    expect(error.fields).toEqual([{ field: "revision", message: "stale" }]);
  });

  it("menghapus sesi dan memicu event saat 401 dengan token", async () => {
    storeSession("tok", testUser);
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);
    fetchMock.mockReturnValueOnce(fail(401, "sesi berakhir"));
    await expect(fetchGuide("payment")).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBeNull();
    expect(getStoredUser()).toBeNull();
    expect(localStorage.getItem("pos.token")).toBeNull();
    expect(localStorage.getItem("pos.user")).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
  });

  it("tidak menghapus sesi saat login ditolak 401", async () => {
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);
    fetchMock.mockReturnValueOnce(fail(401, "email atau kata sandi salah"));
    await expect(login("a@b.test", "x")).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBeNull();
    expect(localStorage.getItem("pos.token")).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
  });

  it("mengubah kegagalan jaringan menjadi ApiError status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("network"));
    await expect(fetchGuide("payment")).rejects.toMatchObject({ status: 0 });
  });

  it("menyimpan sesi hanya di memori dan membuang sesi localStorage lama tanpa memuatnya", () => {
    localStorage.setItem("pos.token", "token-lama");
    localStorage.setItem("pos.user", JSON.stringify(testUser));

    expect(getToken()).toBeNull();
    expect(getStoredUser()).toBeNull();
    expect(localStorage.getItem("pos.token")).toBeNull();
    expect(localStorage.getItem("pos.user")).toBeNull();

    storeSession("tok-baru", testUser);
    expect(getToken()).toBe("tok-baru");
    expect(getStoredUser()).toEqual(testUser);
    expect(localStorage.getItem("pos.token")).toBeNull();
    expect(localStorage.getItem("pos.user")).toBeNull();
  });

  it("mengirim logout POST dengan Bearer dan menerima envelope 200", async () => {
    fetchMock.mockReturnValueOnce(ok(null));
    await expect(logoutRequest("tok")).resolves.toBeUndefined();
    expect(lastCall()).toMatchObject({
      url: "/api/v1/auth/logout",
      method: "POST",
      headers: { Authorization: "Bearer tok" },
    });
  });

  it("menerima logout 204 tanpa body", async () => {
    fetchMock.mockReturnValueOnce(
      Promise.resolve({
        ok: true,
        status: 204,
        json: async () => {
          throw new Error("204 tidak memiliki body");
        },
      } as unknown as Response),
    );
    await expect(logoutRequest("tok")).resolves.toBeUndefined();
    expect(lastCall()).toMatchObject({
      url: "/api/v1/auth/logout",
      method: "POST",
      headers: { Authorization: "Bearer tok" },
    });
  });

  it("memperlakukan logout 401 sebagai token yang sudah tidak berlaku tanpa memicu event", async () => {
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);
    fetchMock.mockReturnValueOnce(fail(401, "token sudah dicabut"));
    await expect(logoutRequest("tok")).resolves.toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
  });

  it("meneruskan kegagalan server logout selain 401 sebagai error", async () => {
    fetchMock.mockReturnValueOnce(fail(500, "server sedang bermasalah"));
    await expect(logoutRequest("tok")).rejects.toMatchObject({
      status: 500,
      message: "server sedang bermasalah",
    });
  });

  it("mengabaikan 401 dari sesi lama walau token baru kebetulan sama", async () => {
    let resolveOld!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveOld = resolve;
      }),
    );
    storeSession("tok", testUser);
    const oldRequest = fetchGuide("payment");
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);

    clearSession();
    storeSession("tok", testUser);
    resolveOld(await fail(401, "sesi lama berakhir"));
    await expect(oldRequest).rejects.toMatchObject({ status: 401 });

    expect(getToken()).toBe("tok");
    expect(getStoredUser()).toEqual(testUser);
    expect(listener).not.toHaveBeenCalled();
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
  });
});
