-- :query harus dibentuk aplikasi dari kata kunci pertanyaan yang sudah dimasking.
SELECT a.id, a.source_label, a.masked_heading, a.masked_text
FROM chunks_fts
JOIN approved_chunks AS a ON a.id = chunks_fts.rowid
WHERE chunks_fts MATCH :query
ORDER BY rank, a.id
LIMIT 3;
