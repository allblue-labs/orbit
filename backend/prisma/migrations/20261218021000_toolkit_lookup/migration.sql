BEGIN;
-- Normalize on write: lower(text) is not leakproof across a PostgreSQL RLS barrier.
ALTER TABLE tk_search_documents
 ADD COLUMN identifier_key text GENERATED ALWAYS AS (lower(normalize(identifier,NFC))) STORED,
 ADD COLUMN title_key text GENERATED ALWAYS AS (lower(normalize(title,NFC))) STORED;
DROP INDEX tk_search_exact;
CREATE INDEX tk_search_exact ON tk_search_documents(release_id,identifier_key,revision_id);
CREATE INDEX tk_search_designation ON tk_search_documents(release_id,title_key,revision_id);
COMMIT;
