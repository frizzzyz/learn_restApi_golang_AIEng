import contextlib
import io
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


SRC = Path(__file__).resolve().parents[1] / "src"
sys.path.insert(0, str(SRC))
import assistant
from gemini import AssistantError
from mask import MaskingError


def envelope(value):
    return {"candidates": [{"finishReason": "STOP", "content": {
        "parts": [{"text": json.dumps(value)}]
    }}]}


class AssistantTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.docs = self.root / "docs"
        self.docs.mkdir()
        self.db = self.root / "index.db"
        self.rules = ["Sinta Contoh", "Jalan Uji 7"]
        self.document = self.docs / "sumber-sintetis.md"
        self.document.write_text(
            "# Status meja\nCheckout tidak mengubah status meja. Status diubah manual.\n"
            "Sinta Contoh, sinta@example.invalid, Jalan Uji 7.\n"
            "## Pembayaran\nMetode pembayaran hanya tunai.\n",
            encoding="utf-8",
        )
        assistant.build_index(self.docs, self.db, self.rules)
        self.client = Mock()
        self.client.generate.return_value = envelope({
            "status": "answered", "answer": "Status meja diubah manual.", "sources": ["S1"]
        })
        self.factory = Mock(return_value=self.client)

    def approve(self):
        with contextlib.closing(sqlite3.connect(self.db)) as db:
            ids = [row[0] for row in db.execute("SELECT id FROM chunks")]
        for chunk_id in ids:
            self.assertTrue(assistant.review_chunk(
                self.db, chunk_id, self.rules, lambda data: "approved"
            ))

    def ask(self, question="Apakah checkout mengubah status meja?", confirm=lambda data: True):
        return assistant.ask(self.db, question, self.rules, confirm, self.factory)

    def test_index_masks_heading_body_and_uses_safe_label(self):
        with contextlib.closing(sqlite3.connect(self.db)) as db:
            rows = db.execute("SELECT masked_text, review_status FROM chunks").fetchall()
            self.assertTrue(all(status == "pending" for _, status in rows))
            self.assertNotIn("sinta@example.invalid", str(rows))
            self.assertNotIn("Sinta Contoh", str(rows))
            self.assertEqual(db.execute("SELECT source_label FROM documents").fetchone()[0], "dokumen-001")
            self.assertEqual(db.execute(
                "SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH 'sinta'"
            ).fetchall(), [])
        self.document.write_text("# Sinta Contoh\nContoh sintetis.", encoding="utf-8")
        assistant.build_index(self.docs, self.db, self.rules)
        with contextlib.closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT masked_heading FROM chunks").fetchone()[0], "[DISAMARKAN]")

    def test_no_hits_pending_blocked_and_cancel_make_no_client(self):
        self.assertEqual(self.ask(), assistant.NOT_FOUND)
        self.approve()
        self.assertEqual(self.ask("refundxyz"), assistant.NOT_FOUND)
        self.assertEqual(self.ask('": * OR ???'), assistant.NOT_FOUND)
        self.assertIn("Dibatalkan", self.ask(confirm=lambda data: False))
        with contextlib.closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE chunks SET review_status = 'blocked'")
        self.assertEqual(self.ask(), assistant.NOT_FOUND)
        self.factory.assert_not_called()

    def test_request_contains_only_masked_sources_and_question(self):
        self.approve()
        answer = self.ask("Checkout Sinta Contoh sinta@example.invalid?")
        self.assertIn("dokumen-001", answer)
        self.client.generate.assert_called_once()
        payload = self.client.generate.call_args.args[0]
        self.assertNotIn("tools", payload)
        self.assertIn("tidak tepercaya", payload["systemInstruction"]["parts"][0]["text"])
        data = json.loads(payload["contents"][0]["parts"][0]["text"])
        self.assertLessEqual(len(data["sources"]), 3)
        self.assertIn("[DISAMARKAN]", data["question"])
        for sensitive in ("Sinta Contoh", "sinta@example.invalid", str(self.root), "sumber-sintetis.md"):
            self.assertNotIn(sensitive, json.dumps(payload))
        config = payload["generationConfig"]
        self.assertEqual(config["responseMimeType"], "application/json")
        self.assertEqual(config["thinkingConfig"], {"thinkingLevel": "LOW"})
        self.assertNotIn("temperature", config)

    def test_preview_cannot_mutate_payload(self):
        self.approve()
        def confirm(data):
            data["question"] = "raw@example.invalid"
            data["sources"][0]["text"] = "raw@example.invalid"
            return True
        self.ask(confirm=confirm)
        self.assertNotIn("raw@example.invalid", str(self.client.generate.call_args))

    def test_rules_change_requires_new_review(self):
        self.approve()
        with self.assertRaises(AssistantError):
            assistant.ask(self.db, "checkout", self.rules + ["manual"], lambda data: True, self.factory)
        self.factory.assert_not_called()

    def test_credentials_blocked_before_client(self):
        self.approve()
        with self.assertRaises(MaskingError):
            self.ask("checkout password=synthetic-example")
        self.factory.assert_not_called()

    def test_unknown_citations_and_malformed_answers_rejected(self):
        self.approve()
        for value in [
            {"status": "answered", "answer": "Tidak.", "sources": ["S99"]},
            {"status": "answered", "answer": "Tidak.", "sources": []},
            {"status": "answered", "answer": "Tidak.", "sources": [{"id": "S1"}]},
            {"status": "not_found", "answer": "Ada jawaban.", "sources": []},
            {"status": "answered", "answer": "sinta@example.invalid", "sources": ["S1"]},
            {"status": "answered", "answer": "Tidak.", "sources": ["S1"], "extra": "x"},
        ]:
            self.client.generate.return_value = envelope(value)
            with self.subTest(value=value), self.assertRaises(AssistantError):
                self.ask()
        self.client.generate.return_value = envelope({
            "status": "not_found", "answer": "", "sources": []
        })
        self.assertEqual(self.ask(), assistant.NOT_FOUND)

    def test_failed_rebuild_preserves_previous_index(self):
        self.approve()
        before = self.db.read_bytes()
        self.document.write_text("api_key=synthetic-example", encoding="utf-8")
        with self.assertRaises(MaskingError):
            assistant.build_index(self.docs, self.db, self.rules)
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(list(self.root.glob("index.db.*")), [])

    def test_rebuild_removes_deleted_sources_and_resets_approval(self):
        self.approve()
        assistant.build_index(self.docs, self.db, self.rules)
        self.assertEqual(self.ask(), assistant.NOT_FOUND)
        self.document.unlink()
        self.assertEqual(assistant.build_index(self.docs, self.db, self.rules), 0)
        with contextlib.closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM documents").fetchone()[0], 0)
        self.assertEqual(self.ask(), assistant.NOT_FOUND)
        self.factory.assert_not_called()

    def test_only_top_level_markdown_and_fenced_heading(self):
        (self.docs / "ignored.txt").write_text("password=synthetic", encoding="utf-8")
        nested = self.docs / "nested"
        nested.mkdir()
        (nested / "ignored.md").write_text("password=synthetic", encoding="utf-8")
        self.document.write_text("# Bagian\n```md\n# Bukan heading\n```\n## Lain\nIsi.",
                                 encoding="utf-8")
        self.assertEqual(assistant.build_index(self.docs, self.db, self.rules), 2)

    def test_missing_index_and_version_rejected_without_client(self):
        with self.assertRaises(AssistantError):
            assistant.ask(self.root / "absent.db", "checkout", [], lambda data: True, self.factory)
        with contextlib.closing(sqlite3.connect(self.db)) as db:
            db.execute("PRAGMA user_version = 99")
        with self.assertRaises(AssistantError):
            self.ask()
        self.factory.assert_not_called()

    def test_no_live_call_in_smoke_without_send(self):
        with patch.object(assistant, "smoke") as smoke, contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(assistant.main(["smoke"]), 0)
            smoke.assert_not_called()

    def test_cli_preview_and_cancel_never_read_environment_or_open_network(self):
        self.approve()
        rules_path, question_path = self.root / "rules.json", self.root / "question.txt"
        rules_path.write_text(json.dumps({"redact": self.rules}), encoding="utf-8")
        question_path.write_text("Apakah checkout mengubah status meja?", encoding="utf-8")
        for flags in ([], ["--send"]):
            with patch("gemini.os") as fake_os, patch("gemini.build_opener") as opener, \
                 patch("builtins.input", return_value="BATAL"), \
                 contextlib.redirect_stdout(io.StringIO()):
                fake_os.environ.get.side_effect = AssertionError("Environment must not be read")
                opener.side_effect = AssertionError("Network must not be opened")
                self.assertEqual(assistant.main([
                    "ask", "--db", str(self.db), "--rules", str(rules_path),
                    "--question-file", str(question_path), *flags
                ]), 0)
                fake_os.environ.get.assert_not_called()
                opener.assert_not_called()

    def test_smoke_fixed_synthetic_prompt(self):
        self.client.generate.return_value = {"candidates": [
            {"finishReason": "STOP", "content": {"parts": [{"text": "OK"}]}}
        ]}
        self.assertEqual(assistant.smoke(self.factory), "OK")
        self.assertEqual(self.client.generate.call_args.args[0]["contents"][0]["parts"][0]["text"],
                         "Balas hanya dengan OK.")

    def test_snapshot_blocks_approval_changes(self):
        self.approve()
        def confirm(data):
            with contextlib.closing(sqlite3.connect(self.db, timeout=0)) as other:
                with self.assertRaises(sqlite3.OperationalError):
                    other.execute("UPDATE chunks SET review_status = 'blocked'")
            return True
        self.ask(confirm=confirm)


if __name__ == "__main__":
    unittest.main()
