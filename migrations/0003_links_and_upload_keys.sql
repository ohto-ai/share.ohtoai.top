ALTER TABLE nodes ADD COLUMN upload_key_id TEXT;

CREATE TABLE IF NOT EXISTS direct_links (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  download_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_direct_links_node ON direct_links(node_id);

CREATE TABLE IF NOT EXISTS upload_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('single', 'multi')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  file_name TEXT,
  size INTEGER,
  md5 TEXT,
  sha1 TEXT,
  sha256 TEXT,
  max_files INTEGER,
  max_total_size INTEGER,
  allowed_extensions TEXT,
  allow_subfolders INTEGER NOT NULL DEFAULT 0,
  used_files INTEGER NOT NULL DEFAULT 0,
  used_bytes INTEGER NOT NULL DEFAULT 0,
  completed_file_id TEXT,
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_upload_keys_parent ON upload_keys(parent_id);
