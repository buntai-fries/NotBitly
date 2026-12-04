CREATE TABLE IF NOT EXISTS links (
    short_id VARCHAR(10) PRIMARY KEY,
    original_url TEXT NOT NULL,
    owner_id VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS clicks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    short_id VARCHAR(10) NOT NULL REFERENCES links (short_id) ON DELETE CASCADE,
    clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    platform VARCHAR(25) NOT NULL DEFAULT 'Unknown',
    country VARCHAR(10) NOT NULL DEFAULT 'Unknown'
);

CREATE INDEX IF NOT EXISTS idx_links ON links (owner_id);

CREATE INDEX IF NOT EXISTS idx_clicks ON clicks (short_id, clicked_at);