import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path


MASKING_VERSION = "local-v1"
MAX_BYTES = 1024 * 1024
MARKER = "[DISAMARKAN]"
EMAIL = re.compile(r"[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+")
NUMBER = re.compile(r"(?:\+|\()?\d[\d .()/-]*")
CREDENTIAL = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----"
    r"|\bBearer\s+\S+"
    r"|\b(?:[a-z][a-z0-9]*_)*(?:api[_ -]?key|password|passwd|secret|access[_ -]?token|"
    r"refresh[_ -]?token|authorization)\b[\"']?\s*[:=]\s*\S+"
    r"|\bAIza[0-9A-Za-z_-]{20,}"
    r"|\bsk-[0-9A-Za-z_-]{12,}"
    r"|\bgh[pousr]_[0-9A-Za-z]{20,}"
    r"|\beyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+"
    r"|\b[a-z][a-z0-9+.-]*://[^/\s:@]+:[^/\s@]+@",
    re.IGNORECASE,
)


class MaskingError(ValueError):
    pass


def normalize(text):
    text = unicodedata.normalize("NFKC", text)
    if any(unicodedata.category(c) == "Cc" and c not in "\n\r\t" for c in text):
        raise MaskingError("Teks mengandung karakter kontrol yang tidak didukung.")
    return "".join(c for c in text if unicodedata.category(c) != "Cf")


def mask_text(text, sensitive_values):
    """Untuk dokumen maupun pertanyaan; hasil tidak pernah otomatis approved."""
    if not isinstance(text, str) or len(text.encode("utf-8")) > MAX_BYTES:
        raise MaskingError("Masukan harus teks UTF-8, maksimal 1 MiB.")
    if not isinstance(sensitive_values, list) or len(sensitive_values) > 500:
        raise MaskingError("Daftar redact harus berupa array, maksimal 500 nilai.")
    values = []
    for value in sensitive_values:
        if not isinstance(value, str) or not 1 <= len(value) <= 256:
            raise MaskingError("Nilai redact harus teks dengan panjang 1–256 karakter.")
        value = normalize(value).strip()
        if not value:
            raise MaskingError("Nilai redact tidak boleh kosong.")
        values.append(value)
    text = normalize(text)
    if not text.strip():
        raise MaskingError("Masukan kosong.")
    if CREDENTIAL.search(text):
        raise MaskingError("Masukan ditolak karena terdeteksi pola kredensial.")

    spans = [m.span() for m in EMAIL.finditer(text)]
    for match in NUMBER.finditer(text):
        value = match.group().rstrip(" .()/-")
        if sum(c.isdecimal() for c in value) >= 7:
            spans.append((match.start(), match.start() + len(value)))
    if values:
        pattern = re.compile("|".join(re.escape(v) for v in sorted(set(values), key=len, reverse=True)),
                             re.IGNORECASE)
        spans.extend(m.span() for m in pattern.finditer(text))

    # Gabungkan rentang supaya masking nama tidak merusak deteksi email yang tumpang tindih.
    merged = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    parts, offset = [], 0
    for start, end in merged:
        parts.extend((text[offset:start], MARKER))
        offset = end
    parts.append(text[offset:])
    return {
        "masked_text": "".join(parts),
        "masking_version": MASKING_VERSION,
        "review_status": "pending",
    }


def read_local(path):
    with path.open("rb") as handle:
        raw = handle.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise MaskingError("Berkas melebihi batas 1 MiB.")
    return raw.decode("utf-8-sig")


def load_rules(path):
    rules = json.loads(read_local(path))
    if not isinstance(rules, dict) or set(rules) != {"redact"}:
        raise MaskingError("Berkas aturan harus berisi hanya field redact.")
    mask_text("validasi", rules["redact"])
    return rules["redact"]


def main(argv=None):
    parser = argparse.ArgumentParser(description="Masking lokal teks UTF-8; tanpa request AI.")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--rules", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        result = mask_text(read_local(args.input), load_rules(args.rules))
        # Jangan menimpa sumber, aturan, atau hasil pemeriksaan sebelumnya.
        with args.output.open("x", encoding="utf-8") as handle:
            json.dump(result, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
    except MaskingError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (OSError, UnicodeError, ValueError):
        print("Gagal membaca masukan/aturan atau membuat keluaran baru. Isi tidak ditampilkan.",
              file=sys.stderr)
        return 1
    print("Hasil masking lokal dibuat. Status pending: wajib diperiksa sebelum digunakan.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
