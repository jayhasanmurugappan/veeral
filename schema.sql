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

-- Admin tracking: every sign-in, page view, 30 s time ping and voice/token usage, with IP and approximate city.
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL,
  email TEXT, phone TEXT, sid TEXT, ip TEXT, city TEXT, region TEXT, country TEXT, ua TEXT, units REAL, extra TEXT
);
CREATE INDEX IF NOT EXISTS events_kind_ts ON events (kind, ts);
CREATE INDEX IF NOT EXISTS events_email_ts ON events (email, ts);
CREATE INDEX IF NOT EXISTS events_sid_kind ON events (sid, kind, ts);
