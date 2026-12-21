export type ParsedCash =
  | { ok: true; value: string }
  | { ok: false; error: string };

/**
 * Validasi nominal tutup shift sebagai string desimal eksak.
 * Menerima titik atau koma sebagai pemisah desimal, maksimal dua desimal,
 * dan menolak nilai >= 10^18 tanpa melewati floating point.
 */
export function parseCountedCash(raw: string): ParsedCash {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false, error: "Nominal tunai wajib diisi." };
  }
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      error: "Masukkan angka nonnegatif tanpa pemisah ribuan, maksimal dua desimal (contoh 100000.50).",
    };
  }
  const integerPart = match[1].replace(/^0+(?=\d)/, "");
  if (integerPart.length > 18) {
    return { ok: false, error: "Nominal harus kurang dari 10^18." };
  }
  const fraction = match[2];
  return { ok: true, value: fraction ? `${integerPart}.${fraction}` : integerPart };
}

export type ParsedRedact =
  | { ok: true; values: string[] }
  | { ok: false; error: string };

export function parseRedactInput(raw: string): ParsedRedact {
  const values = raw
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (values.length > 500) {
    return { ok: false, error: "Maksimal 500 nilai redact." };
  }
  if (values.some((value) => [...value].length > 256)) {
    return { ok: false, error: "Setiap nilai redact maksimal 256 karakter." };
  }
  return { ok: true, values };
}

export function decimalSign(value: string): -1 | 0 | 1 {
  const trimmed = value.trim();
  if (trimmed.startsWith("-")) {
    return /[1-9]/.test(trimmed) ? -1 : 0;
  }
  if (!/[1-9]/.test(trimmed)) {
    return 0;
  }
  return 1;
}

export function runeLength(value: string): number {
  return [...value].length;
}

export function parseSourceText(raw: string): { ok: true; text: string } | { ok: false; error: string } {
  const length = runeLength(raw);
  if (raw.trim() === "") {
    return { ok: false, error: "Teks SOP wajib diisi." };
  }
  if (length > 20000) {
    return { ok: false, error: "Teks SOP maksimal 20.000 karakter sebelum masking." };
  }
  return { ok: true, text: raw };
}

export function parseDraftBody(raw: string): { ok: true; body: string } | { ok: false; error: string } {
  if (raw.trim() === "") {
    return { ok: false, error: "Isi draf wajib diisi." };
  }
  if (runeLength(raw) > 20000) {
    return { ok: false, error: "Isi draf maksimal 20.000 karakter." };
  }
  return { ok: true, body: raw };
}
