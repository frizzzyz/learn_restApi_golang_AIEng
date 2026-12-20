import json
import os
import re
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


MAX_RESPONSE_BYTES = 256 * 1024
TIMEOUT_SECONDS = 90


class AssistantError(Exception):
    pass


class _RejectRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise AssistantError("Pengalihan permintaan Gemini ditolak.")

    def http_error_302(self, req, fp, code, msg, headers):
        fp.close()
        raise AssistantError("Pengalihan permintaan Gemini ditolak.")

    http_error_301 = http_error_302
    http_error_303 = http_error_302
    http_error_307 = http_error_302
    http_error_308 = http_error_302


def _http_message(status):
    if status == 400:
        return "Permintaan Gemini tidak valid."
    if status in (401, 403):
        return "Akses Gemini ditolak."
    if status == 404:
        return "Model Gemini tidak tersedia."
    if status == 429:
        return "Batas permintaan Gemini tercapai."
    if 500 <= status <= 599:
        return "Layanan Gemini sedang bermasalah."
    return "Permintaan Gemini gagal."


def response_text(response: dict) -> str:
    invalid = "Respons Gemini tidak valid atau diblokir."
    if not isinstance(response, dict):
        raise AssistantError(invalid)
    try:
        size = len(json.dumps(response, ensure_ascii=False, allow_nan=False,
                              separators=(",", ":")).encode("utf-8"))
    except (TypeError, ValueError, RecursionError):
        raise AssistantError(invalid) from None
    if size > MAX_RESPONSE_BYTES:
        raise AssistantError("Respons Gemini terlalu besar.")
    if "error" in response:
        raise AssistantError(invalid)
    feedback = response.get("promptFeedback", {})
    if not isinstance(feedback, dict) or feedback.get("blockReason"):
        raise AssistantError(invalid)
    candidates = response.get("candidates")
    if not isinstance(candidates, list) or len(candidates) != 1:
        raise AssistantError(invalid)
    candidate = candidates[0]
    if not isinstance(candidate, dict) or candidate.get("finishReason") != "STOP":
        raise AssistantError(invalid)
    for source in (feedback, candidate):
        ratings = source.get("safetyRatings", [])
        if not isinstance(ratings, list) or any(
            not isinstance(rating, dict)
            or ("blocked" in rating and rating["blocked"] is not False)
            for rating in ratings
        ):
            raise AssistantError(invalid)
    content = candidate.get("content")
    if not isinstance(content, dict) or content.get("role", "model") != "model":
        raise AssistantError(invalid)
    parts = content.get("parts")
    if not isinstance(parts, list) or not parts:
        raise AssistantError(invalid)
    texts = []
    for part in parts:
        if (
            not isinstance(part, dict)
            or set(part) - {"text", "thought", "thoughtSignature"}
            or not isinstance(part.get("text"), str)
            or not part["text"]
            or ("thought" in part and part["thought"] is not False)
            or ("thoughtSignature" in part and not isinstance(part["thoughtSignature"], str))
        ):
            raise AssistantError(invalid)
        texts.append(part["text"])
    text = "".join(texts)
    if not text.strip():
        raise AssistantError(invalid)
    return text


class GeminiClient:
    def __init__(self, api_key, model="gemini-3.8-flash"):
        if not isinstance(api_key, str) or not api_key:
            raise AssistantError(
                "GEMINI_API_KEY belum diisi di terminal ini. Setel ulang lalu jalankan lagi."
            )
        if any(ord(char) < 33 or ord(char) > 126 for char in api_key):
            raise AssistantError(
                "GEMINI_API_KEY mengandung spasi atau karakter tidak valid."
            )
        if not isinstance(model, str) or not re.fullmatch(r"gemini-[a-zA-Z0-9.-]+", model):
            raise AssistantError("Konfigurasi model Gemini tidak valid.")
        self._api_key = api_key
        self.model = model
        self._url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            + model + ":generateContent"
        )

    @classmethod
    def from_environment(cls):
        return cls(os.environ.get("GEMINI_API_KEY", ""),
                   os.environ.get("GEMINI_MODEL", "gemini-3.8-flash"))

    def generate(self, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise AssistantError("Permintaan Gemini tidak valid.")
        try:
            body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (TypeError, ValueError, RecursionError):
            raise AssistantError("Permintaan Gemini tidak valid.") from None
        request = Request(self._url, data=body, method="POST", headers={
            "Content-Type": "application/json",
            "x-goog-api-key": self._api_key,
        })
        try:
            opener = build_opener(ProxyHandler({}), _RejectRedirects())
            with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
                if response.status != 200:
                    raise AssistantError(_http_message(response.status))
                raw = response.read(MAX_RESPONSE_BYTES + 1)
        except HTTPError as error:
            message = _http_message(error.code)
            error.close()
            raise AssistantError(message) from None
        except TimeoutError:
            raise AssistantError("Waktu permintaan Gemini habis.") from None
        except (URLError, OSError, HTTPException, ValueError):
            raise AssistantError("Tidak dapat menghubungi Gemini.") from None
        if len(raw) > MAX_RESPONSE_BYTES:
            raise AssistantError("Respons Gemini terlalu besar.")
        try:
            result = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            raise AssistantError("Respons Gemini tidak valid.") from None
        response_text(result)
        return result
