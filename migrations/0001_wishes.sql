CREATE TABLE IF NOT EXISTS wishes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  message TEXT NOT NULL,
  emblem TEXT NOT NULL,
  duration INTEGER NOT NULL,
  poster BLOB NOT NULL,
  video_file TEXT,
  video_type TEXT,
  video_bytes INTEGER NOT NULL DEFAULT 0,
  -- Set once the video is stored. A wish without it is unfinished and never listed.
  posted_at INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS wishes_wall ON wishes (posted_at DESC, id DESC) WHERE posted_at IS NOT NULL AND hidden = 0;
