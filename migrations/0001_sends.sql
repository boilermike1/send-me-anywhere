-- Send Me Anywhere: one row per request, including blocked ones.
CREATE TABLE sends (
  id            TEXT PRIMARY KEY,           -- random UUID, also the image name
  created_at    INTEGER NOT NULL,           -- unix ms
  visitor       TEXT NOT NULL,              -- salted hash of the visitor's IP, never the IP itself
  input         TEXT NOT NULL,              -- what the visitor typed
  era           TEXT,
  status        TEXT NOT NULL,              -- working | done | blocked | refused | error
  screen_reason TEXT,                       -- visitor-facing reason when blocked
  category      TEXT,                       -- screening category
  title         TEXT,                       -- short caption, e.g. "Gettysburg, 1863"
  scene         TEXT,                       -- rewritten scene sent to Gemini
  check_ok      INTEGER,                    -- 1 = image passed the safety check
  check_note    TEXT,
  cost_usd      REAL NOT NULL DEFAULT 0,
  image_key     TEXT,                       -- R2 key
  image_type    TEXT,
  gallery       TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | hidden
  ms            INTEGER
);
CREATE INDEX sends_created ON sends (created_at);
CREATE INDEX sends_visitor ON sends (visitor, created_at);
CREATE INDEX sends_gallery ON sends (gallery, status, created_at);
