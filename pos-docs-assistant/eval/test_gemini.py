import copy
import io
import json
import sys
import traceback
import unittest
from http.client import IncompleteRead
from pathlib import Path
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from gemini import AssistantError, GeminiClient, MAX_RESPONSE_BYTES, TIMEOUT_SECONDS, response_text


def envelope():
    return {"candidates": [{
        "finishReason": "STOP",
        "content": {"role": "model", "parts": [{"text": "Jawaban uji."}]},
    }]}


class GeminiTest(unittest.TestCase):
    def setUp(self):
        self.builder = patch("gemini.build_opener").start()
        self.addCleanup(patch.stopall)
        self.opener = self.builder.return_value
        self.response = self.opener.open.return_value.__enter__.return_value
        self.response.status = 200
        self.response.read.return_value = json.dumps(envelope()).encode()
        self.client = GeminiClient("synthetic-key")

    def test_fixed_request_and_envelope(self):
        payload = {"contents": [{"parts": [{"text": "Pertanyaan uji."}]}]}
        self.assertEqual(self.client.generate(payload), envelope())
        self.opener.open.assert_called_once()
        args, kwargs = self.opener.open.call_args
        request = args[0]
        self.assertEqual(request.full_url,
                         "https://generativelanguage.googleapis.com/v1beta/models/"
                         "gemini-3.8-flash:generateContent")
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(json.loads(request.data), payload)
        self.assertEqual(request.get_header("X-goog-api-key"), "synthetic-key")
        self.assertEqual(request.get_header("Content-type"), "application/json")
        self.assertNotIn("synthetic-key", request.full_url)
        self.assertEqual(kwargs, {"timeout": TIMEOUT_SECONDS})
        self.response.read.assert_called_once_with(MAX_RESPONSE_BYTES + 1)
        self.response.__exit__.assert_not_called()

    def test_no_proxies_and_redirects(self):
        self.client.generate({})
        proxy, redirects = self.builder.call_args.args
        self.assertIsInstance(proxy, ProxyHandler)
        self.assertEqual(proxy.proxies, {})
        self.assertIsInstance(redirects, HTTPRedirectHandler)
        for status in (301, 302, 303, 307, 308):
            with self.subTest(status=status):
                stream = MagicMock()
                with self.assertRaises(AssistantError):
                    getattr(redirects, "http_error_" + str(status))(
                        None, stream, status, "synthetic-sensitive",
                        {"Location": "https://example.invalid/"})
                stream.close.assert_called_once()
        with self.assertRaises(AssistantError):
            redirects.redirect_request(None, None, 302, "", {},
                                       "https://example.invalid/")
        self.opener.open.assert_called_once()

    def test_configuration_rejected_without_transport(self):
        with self.assertRaises(AssistantError) as caught:
            GeminiClient("")
        self.assertIn("GEMINI_API_KEY belum diisi", str(caught.exception))
        with self.assertRaises(AssistantError) as caught:
            GeminiClient("synthetic key")
        self.assertIn("spasi", str(caught.exception))
        for key in (None, "", "a b", "a\nb", "a\tb", "a\x00b", "a\x7fb", "a\u200bb"):
            with self.subTest(key=repr(key)), self.assertRaises(AssistantError):
                GeminiClient(key)
        for model in (None, "", "other", "gemini-", "gemini-x\n", "gemini-x?a=b",
                      "gemini-../x", "https://example.invalid"):
            with self.subTest(model=model), self.assertRaises(AssistantError):
                GeminiClient("synthetic-key", model)
        self.builder.assert_not_called()

    def test_custom_model(self):
        GeminiClient("synthetic-key", "gemini-test.1").generate({})
        request = self.opener.open.call_args.args[0]
        self.assertTrue(request.full_url.endswith("/gemini-test.1:generateContent"))

    def test_http_errors_are_sanitized_without_retry(self):
        for code in (300, 400, 401, 403, 404, 429, 500, 502, 503, 599):
            with self.subTest(code=code):
                self.opener.open.reset_mock()
                body = io.BytesIO(b"synthetic-sensitive-body")
                self.opener.open.side_effect = HTTPError(
                    "https://example.invalid/synthetic-key", code,
                    "synthetic-sensitive-message", {}, body)
                try:
                    self.client.generate({})
                except AssistantError:
                    rendered = traceback.format_exc()
                else:
                    self.fail("Expected AssistantError")
                self.assertNotIn("synthetic-", rendered)
                self.assertTrue(body.closed)
                self.opener.open.assert_called_once()

    def test_network_errors_are_sanitized_without_retry(self):
        for error in (TimeoutError("synthetic-key"), URLError("synthetic-key"),
                      OSError("synthetic-key"), IncompleteRead(b"synthetic-key")):
            with self.subTest(error=type(error).__name__):
                self.opener.open.reset_mock()
                self.opener.open.side_effect = error
                with self.assertRaises(AssistantError) as caught:
                    self.client.generate({})
                self.assertNotIn("synthetic-key", str(caught.exception))
                self.assertTrue(caught.exception.__suppress_context__)
                self.opener.open.assert_called_once()

    def test_body_read_failure_is_sanitized(self):
        self.response.read.side_effect = TimeoutError("synthetic-key")
        with self.assertRaises(AssistantError) as caught:
            self.client.generate({})
        self.assertNotIn("synthetic-key", str(caught.exception))
        self.opener.open.assert_called_once()

    def test_invalid_payload_does_not_open(self):
        circular = {}
        circular["self"] = circular
        for payload in (None, [], {"bad": object()}, {"bad": float("nan")}, circular):
            with self.subTest(kind=type(payload).__name__), self.assertRaises(AssistantError):
                self.client.generate(payload)
        self.builder.assert_not_called()

    def test_bad_response_bytes(self):
        for raw in (b"", b"not json", b"\xff", b"[]", b"null", b"{}",
                    b'{"error": {"message": "synthetic-key"}}',
                    b"x" * (MAX_RESPONSE_BYTES + 1)):
            with self.subTest(length=len(raw)):
                self.response.read.return_value = raw
                with self.assertRaises(AssistantError) as caught:
                    self.client.generate({})
                self.assertNotIn("synthetic-key", str(caught.exception))

    def test_non_success_status(self):
        self.response.status = 302
        with self.assertRaises(AssistantError):
            self.client.generate({})
        self.response.read.assert_not_called()
        self.opener.open.assert_called_once()


class ResponseTextTest(unittest.TestCase):
    def test_text_parts_preserve_spacing(self):
        response = envelope()
        response["candidates"][0]["content"]["parts"] = [
            {"text": "Satu "}, {"text": "dua.", "thought": False}]
        self.assertEqual(response_text(response), "Satu dua.")

    def test_signature_metadata_is_not_rendered(self):
        response = envelope()
        response["candidates"][0]["content"]["parts"][0]["thoughtSignature"] = "synthetic-signature"
        self.assertEqual(response_text(response), "Jawaban uji.")

    def test_invalid_candidate_and_blocking(self):
        cases = [None, [], {}, {"candidates": []},
                 {"candidates": [None]}, {"candidates": [{}, {}]}]
        for reason in (None, "", "MAX_TOKENS", "SAFETY", "RECITATION"):
            response = envelope()
            response["candidates"][0]["finishReason"] = reason
            cases.append(response)
        for feedback in (None, [], {"blockReason": "SAFETY"},
                         {"safetyRatings": [{"blocked": True}]}):
            response = envelope()
            response["promptFeedback"] = feedback
            cases.append(response)
        for ratings in (None, [None], [{"blocked": True}], [{"blocked": "false"}]):
            response = envelope()
            response["candidates"][0]["safetyRatings"] = ratings
            cases.append(response)
        for response in cases:
            with self.subTest(response=response), self.assertRaises(AssistantError):
                response_text(response)

    def test_invalid_content_and_parts(self):
        for content in (None, [], {}, {"role": "user", "parts": [{"text": "x"}]}):
            response = envelope()
            response["candidates"][0]["content"] = content
            with self.subTest(content=content), self.assertRaises(AssistantError):
                response_text(response)
        for parts in (None, {}, [], [None], [{}], [{"text": ""}], [{"text": 1}],
                      [{"text": " "}], [{"text": "x", "thought": True}],
                      [{"text": "x", "thought": 0}], [{"functionCall": {}}],
                      [{"text": "x", "inlineData": {}}],
                      [{"text": "x"}, {"thought": True, "text": "hidden"}]):
            response = envelope()
            response["candidates"][0]["content"]["parts"] = parts
            with self.subTest(parts=parts), self.assertRaises(AssistantError):
                response_text(response)

    def test_size_and_malformed_metadata(self):
        for value in ("x" * MAX_RESPONSE_BYTES, float("nan"), object(), "\ud800"):
            response = copy.deepcopy(envelope())
            response["metadata"] = value
            with self.subTest(kind=type(value).__name__), self.assertRaises(AssistantError):
                response_text(response)


if __name__ == "__main__":
    unittest.main()
