import sqlite3
import unittest
from pathlib import Path


SRC = Path(__file__).resolve().parents[1] / "src"


class SchemaTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript((SRC / "schema.sql").read_text(encoding="utf-8"))
        self.db.execute(
            "INSERT INTO documents(source_label, masked_sha256) VALUES (?, ?)",
            ("dokumen-001", "a" * 64),
        )
        self.search_sql = (SRC / "search.sql").read_text(encoding="utf-8")

    def chunk(self, ordinal=0):
        return self.db.execute(
            """INSERT INTO chunks
               (document_id, ordinal, level, masked_heading, masked_text, masking_version)
               VALUES (1, ?, 1, 'Checkout', 'Pelanggan [NAMA] membayar tunai.', 'v1')""",
            (ordinal,),
        ).lastrowid

    def search(self, query='"tunai"'):
        return self.db.execute(self.search_sql, {"query": query}).fetchall()

    def approve(self):
        self.db.execute("UPDATE chunks SET review_status = 'approved'")

    def test_pending_and_blocked_excluded(self):
        self.chunk()
        self.assertEqual(self.search(), [])
        self.approve()
        self.assertEqual(len(self.search()), 1)
        self.db.execute("UPDATE chunks SET review_status = 'blocked'")
        self.assertEqual(self.search(), [])
        self.assertEqual(self.search('"tidakada"'), [])

    def test_changes_revoke_approval_and_sync_fts(self):
        self.chunk()
        self.approve()
        self.db.execute(
            """UPDATE chunks SET masked_text = 'Pembayaran sintetis.',
               review_status = 'approved'"""
        )
        self.assertEqual(self.search('"sintetis"'), [])
        self.approve()
        self.assertEqual(self.search(), [])
        self.assertEqual(len(self.search('"sintetis"')), 1)
        for update in [
            "UPDATE chunks SET masked_heading = 'Contoh'",
            "UPDATE chunks SET masking_version = 'v2'",
            "UPDATE documents SET source_label = 'dokumen-002'",
            "UPDATE documents SET masked_sha256 = '" + "b" * 64 + "'",
        ]:
            self.approve()
            self.db.execute(update)
            self.assertEqual(self.search('"sintetis"'), [])
        self.db.execute(
            "INSERT INTO chunks_fts(chunks_fts, rank) VALUES ('integrity-check', 1)"
        )

    def test_limit_and_cascade_delete(self):
        for ordinal in range(5):
            self.chunk(ordinal)
        self.approve()
        self.assertEqual(len(self.search()), 3)
        self.db.execute("DELETE FROM documents")
        self.assertEqual(self.search(), [])
        self.assertEqual(self.db.execute("SELECT count(*) FROM chunks").fetchone()[0], 0)
        self.db.execute(
            "INSERT INTO chunks_fts(chunks_fts, rank) VALUES ('integrity-check', 1)"
        )

    def test_constraints(self):
        self.chunk()
        for sql in [
            "UPDATE chunks SET review_status = 'unknown'",
            "UPDATE chunks SET review_status = NULL",
            "UPDATE chunks SET masking_version = ''",
            "UPDATE chunks SET masked_text = ' '",
            "UPDATE chunks SET document_id = 999",
            "UPDATE documents SET masked_sha256 = 'not-a-hash'",
        ]:
            with self.subTest(sql=sql), self.assertRaises(sqlite3.IntegrityError):
                self.db.execute(sql)

    def test_empty_new_index(self):
        self.assertEqual(self.db.execute("PRAGMA user_version").fetchone()[0], 2)
        self.assertEqual(self.search(), [])


if __name__ == "__main__":
    unittest.main()
