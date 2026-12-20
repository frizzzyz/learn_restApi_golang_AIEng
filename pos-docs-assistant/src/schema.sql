-- Hanya hasil masking lokal; SQL tidak mendeteksi data sensitif.
-- Bangun database baru, bukan migrasi teks asli ke file indeks ini.
PRAGMA foreign_keys = ON;
PRAGMA user_version = 2;

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE documents (
  id     INTEGER PRIMARY KEY,
  source_label TEXT NOT NULL UNIQUE CHECK (length(trim(source_label)) > 0),
  masked_sha256 TEXT NOT NULL CHECK (
    length(masked_sha256) = 64 AND masked_sha256 NOT GLOB '*[^0-9a-f]*'
  )
);

CREATE TABLE chunks (
  id          INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL CHECK (ordinal >= 0),        -- urutan potongan dalam dokumen
  level       INTEGER NOT NULL CHECK (level BETWEEN 0 AND 6), -- 0 = teks sebelum heading pertama
  masked_heading TEXT NOT NULL,
  masked_text TEXT NOT NULL CHECK (length(trim(masked_text)) > 0),
  masking_version TEXT NOT NULL CHECK (length(trim(masking_version)) > 0),
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'approved', 'blocked')),
  UNIQUE (document_id, ordinal)
);

CREATE VIRTUAL TABLE chunks_fts USING fts5(
  masked_heading,
  masked_text,
  content = 'chunks',
  content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER chunks_after_insert AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, masked_heading, masked_text)
  VALUES (new.id, new.masked_heading, new.masked_text);
END;

CREATE TRIGGER chunks_after_delete AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, masked_heading, masked_text)
  VALUES ('delete', old.id, old.masked_heading, old.masked_text);
END;

CREATE TRIGGER chunks_after_update
AFTER UPDATE OF id, masked_heading, masked_text ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, masked_heading, masked_text)
  VALUES ('delete', old.id, old.masked_heading, old.masked_text);
  INSERT INTO chunks_fts(rowid, masked_heading, masked_text)
  VALUES (new.id, new.masked_heading, new.masked_text);
END;

-- Perubahan isi atau asal sumber membatalkan persetujuan sebelumnya.
CREATE TRIGGER chunks_require_review
AFTER UPDATE OF id, document_id, ordinal, level, masked_heading, masked_text, masking_version
ON chunks BEGIN
  UPDATE chunks SET review_status = 'pending' WHERE id = new.id;
END;

CREATE TRIGGER documents_require_review
AFTER UPDATE OF source_label, masked_sha256 ON documents BEGIN
  UPDATE chunks SET review_status = 'pending' WHERE document_id = new.id;
END;

-- View ini memfilter persetujuan, bukan pengganti kontrol akses aplikasi.
CREATE VIEW approved_chunks AS
SELECT c.id, d.source_label, c.masked_heading, c.masked_text
FROM chunks AS c
JOIN documents AS d ON d.id = c.document_id
WHERE c.review_status = 'approved';
