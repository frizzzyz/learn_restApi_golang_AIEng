import contextlib
import hashlib
import io
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path


SRC = Path(__file__).resolve().parents[1] / "src"
sys.path.insert(0, str(SRC))
from mask import MAX_BYTES, MaskingError, main, mask_text


class MaskTest(unittest.TestCase):
    def test_email_phone_id_and_explicit_values(self):
        text = "# Sinta Contoh\nsinta@example.invalid, +62 812-3456-7890; NIK 1234567890123456; Jalan Uji 7."
        result = mask_text(text, ["Sinta Contoh", "Jalan Uji 7"])
        for original in ("Sinta", "example.invalid", "812", "1234567890123456", "Jalan Uji"):
            self.assertNotIn(original, result["masked_text"])
        self.assertEqual(result["review_status"], "pending")
        self.assertEqual(set(result), {"masked_text", "masking_version", "review_status"})

    def test_overlapping_literals_and_email(self):
        result = mask_text("sinta@example.invalid", ["sinta", "sinta@example.invalid"])
        self.assertEqual(result["masked_text"], "[DISAMARKAN]")
        result = mask_text("Alamat sinta@example.invalid rumah rahasia", [
            "sinta@example.invalid rumah rahasia"
        ])
        self.assertEqual(result["masked_text"], "Alamat [DISAMARKAN]")

    def test_unicode_and_case(self):
        result = mask_text("SINTA, ｓｉｎｔａ＠example.invalid, ０８１２\u200b３４５６７８９０",
                           ["sinta"])
        self.assertEqual(result["masked_text"], "[DISAMARKAN], [DISAMARKAN], [DISAMARKAN]")

    def test_plain_question_stays_pending(self):
        text = "Apakah checkout 2 item mengubah status meja?"
        self.assertEqual(mask_text(text, [])["masked_text"], text)
        self.assertEqual(mask_text(text, [])["review_status"], "pending")

    def test_unknown_name_needs_review(self):
        result = mask_text("Nama yang belum didaftarkan tetap ada.", [])
        self.assertIn("belum didaftarkan", result["masked_text"])
        self.assertEqual(result["review_status"], "pending")

    def test_credentials_rejected_before_redaction(self):
        for text in [
            'GEMINI_API_KEY = "AIza' + "x" * 30 + '"',
            "Authorization: Bearer synthetic-example",
            '{"password": "synthetic-example"}',
            "-----BEGIN PRIVATE KEY-----",
            "sk-" + "x" * 25,
            "eyJexample.payload.signature",
            "api\u200b_key=synthetic-example",
            "JWT_SECRET=synthetic-example",
            "GEMINI_API_KEY=synthetic-example",
            "postgres://synthetic:synthetic@localhost/test",
        ]:
            with self.subTest(text=text), self.assertRaises(MaskingError):
                mask_text(text, [text])

    def test_invalid_input_and_rules(self):
        for text, rules in [
            ("", []), ("x" * (MAX_BYTES + 1), []), ("bad\x00text", []),
            ("teks", None), ("teks", [None]), ("teks", [" "]),
            ("teks", ["x" * 257]), ("teks", ["x"] * 501),
        ]:
            with self.subTest(rules=type(rules)), self.assertRaises(MaskingError):
                mask_text(text, rules)

    def test_masked_result_can_enter_schema_without_approval(self):
        result = mask_text("Sinta sinta@example.invalid membayar tunai.", ["Sinta"])
        with contextlib.closing(sqlite3.connect(":memory:")) as db:
            db.executescript((SRC / "schema.sql").read_text(encoding="utf-8"))
            db.execute("INSERT INTO documents(source_label, masked_sha256) VALUES (?, ?)",
                       ("dokumen-001", hashlib.sha256(result["masked_text"].encode()).hexdigest()))
            db.execute(
                """INSERT INTO chunks(document_id, ordinal, level, masked_heading,
                   masked_text, masking_version, review_status) VALUES (1, 0, 0, '', ?, ?, ?)""",
                (result["masked_text"], result["masking_version"], result["review_status"]),
            )
            self.assertEqual(db.execute("SELECT * FROM approved_chunks").fetchall(), [])
            self.assertEqual(db.execute(
                "SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH 'sinta'"
            ).fetchall(), [])


class MaskCliTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.source, self.rules, self.output = root / "input.txt", root / "rules.json", root / "out.json"
        self.source.write_text("Sinta sinta@example.invalid", encoding="utf-8")
        self.rules.write_text('{"redact": ["Sinta"]}', encoding="utf-8")

    def run_cli(self):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = main(["--input", str(self.source), "--rules", str(self.rules),
                         "--output", str(self.output)])
        logs = stdout.getvalue() + stderr.getvalue()
        self.assertNotIn("Sinta", logs)
        self.assertNotIn("example.invalid", logs)
        return code

    def test_success_and_no_overwrite(self):
        self.assertEqual(self.run_cli(), 0)
        result = json.loads(self.output.read_text(encoding="utf-8"))
        self.assertEqual(result["review_status"], "pending")
        self.assertNotIn("example.invalid", result["masked_text"])
        before = self.output.read_bytes()
        self.assertEqual(self.run_cli(), 1)
        self.assertEqual(self.output.read_bytes(), before)
        self.assertIn("Sinta", self.source.read_text(encoding="utf-8"))

    def test_rejected_input_produces_no_file(self):
        self.source.write_text("password=Sinta", encoding="utf-8")
        self.assertEqual(self.run_cli(), 1)
        self.assertFalse(self.output.exists())

    def test_invalid_rules_produce_no_file(self):
        self.rules.write_text('{"redact": ["Sinta"], "approved": true}', encoding="utf-8")
        self.assertEqual(self.run_cli(), 1)
        self.assertFalse(self.output.exists())

    def test_invalid_encoding_produces_no_file(self):
        self.source.write_bytes(b"\xffSinta")
        self.assertEqual(self.run_cli(), 1)
        self.assertFalse(self.output.exists())

    def test_cannot_overwrite_source(self):
        before = self.source.read_bytes()
        self.output = self.source
        self.assertEqual(self.run_cli(), 1)
        self.assertEqual(self.source.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
