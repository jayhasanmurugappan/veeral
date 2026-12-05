-- MurugappanAI (an India4o property): every recorded conversation becomes our own dataset.
-- Append-only by design: the functions only ever INSERT. Audio is not stored, only the text.
CREATE TABLE IF NOT EXISTS convo (
  id         TEXT PRIMARY KEY,
  ts         INTEGER NOT NULL,
  who        TEXT NOT NULL,      -- SHA-256 of the verified email
  lang       TEXT NOT NULL,      -- gu, ta, en, mr, hi
  transcript TEXT NOT NULL,
  answer     TEXT NOT NULL,
  model      TEXT NOT NULL,
  secs       REAL,
  tokens_in  INTEGER,
  tokens_out INTEGER,
  source     TEXT NOT NULL DEFAULT 'prt-dtwin-veeral-101'
);
CREATE INDEX IF NOT EXISTS convo_who_ts ON convo (who, ts);
