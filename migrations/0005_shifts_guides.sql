CREATE TABLE shifts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id),
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at TIMESTAMPTZ,
    transaction_count BIGINT,
    cash_total NUMERIC(20,2),
    counted_cash NUMERIC(20,2),
    difference NUMERIC(20,2),
    CHECK (closed_at IS NULL OR (transaction_count IS NOT NULL AND cash_total IS NOT NULL AND counted_cash IS NOT NULL AND counted_cash >= 0 AND difference IS NOT NULL))
);
CREATE UNIQUE INDEX shifts_one_open_per_user ON shifts(user_id) WHERE closed_at IS NULL;
ALTER TABLE sales ADD COLUMN shift_id BIGINT REFERENCES shifts(id);
CREATE INDEX sales_shift_id ON sales(shift_id);

CREATE TABLE sop_sources (
    id BIGSERIAL PRIMARY KEY,
    text TEXT NOT NULL,
    created_by BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE sop_drafts (
    id BIGSERIAL PRIMARY KEY,
    page TEXT NOT NULL CHECK (page IN ('tables', 'payment')),
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'cashier')),
    source_ids TEXT NOT NULL,
    payload TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('preview', 'generating', 'review', 'failed', 'rejected', 'published')),
    revision BIGINT NOT NULL DEFAULT 1,
    base_version BIGINT NOT NULL DEFAULT 0,
    created_by BIGINT NOT NULL REFERENCES users(id),
    published_by BIGINT REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE guides (
    id BIGSERIAL PRIMARY KEY,
    page TEXT NOT NULL CHECK (page IN ('tables', 'payment')),
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'cashier')),
    body TEXT NOT NULL DEFAULT '',
    version BIGINT NOT NULL DEFAULT 0,
    draft_id BIGINT REFERENCES sop_drafts(id),
    UNIQUE(page, role)
);
INSERT INTO guides(page, role)
SELECT p.page, r.role FROM (VALUES ('tables'), ('payment')) AS p(page)
CROSS JOIN (VALUES ('owner'), ('admin'), ('cashier')) AS r(role);
