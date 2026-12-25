-- カードマスタ
CREATE TABLE IF NOT EXISTS cards (
    card_id          TEXT    NOT NULL,
    name             TEXT    NOT NULL,
    normalized_name  TEXT    NOT NULL,
    card_type        TEXT    NOT NULL,
    cost             INTEGER,
    power            INTEGER,
    civilizations    TEXT    NOT NULL,
    races            TEXT    NOT NULL,
    pool             TEXT    NOT NULL,

    PRIMARY KEY (card_id)
);

-- 収録版マスタ
CREATE TABLE IF NOT EXISTS printings (
    printing_id      TEXT    NOT NULL,
    card_id          TEXT    NOT NULL,
    set_code         TEXT    NOT NULL,
    card_number      TEXT    NOT NULL,
    effect_text      TEXT,
    rarity           TEXT,
    release_date     TEXT,
    source_type      TEXT    NOT NULL,

    PRIMARY KEY (printing_id),

    FOREIGN KEY (card_id)
        REFERENCES cards (card_id)
        ON DELETE CASCADE,

    UNIQUE (set_code, card_number)
);

-- カードIDによる収録版検索用インデックス
CREATE INDEX IF NOT EXISTS idx_printings_card_id
    ON printings (card_id);