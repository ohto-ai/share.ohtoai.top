-- share.ohtoai.top · 初始表结构（共用 D1：ohtoai-apps-db）
-- 迁移记录表：share_migrations（见 wrangler.jsonc）

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS share_nodes (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES share_nodes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('folder', 'file')),
  name TEXT NOT NULL,
  description TEXT,
  visibility TEXT NOT NULL DEFAULT 'inherit'
    CHECK (visibility IN ('inherit', 'public', 'password', 'private')),
  password_hash TEXT,
  object_key TEXT,
  size INTEGER,
  content_type TEXT,
  etag TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  download_count INTEGER NOT NULL DEFAULT 0,
  upload_key_id TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_share_nodes_parent_name
  ON share_nodes(IFNULL(parent_id, ''), name);
CREATE INDEX IF NOT EXISTS idx_share_nodes_parent ON share_nodes(parent_id);
CREATE INDEX IF NOT EXISTS idx_share_nodes_kind ON share_nodes(kind);

CREATE TABLE IF NOT EXISTS share_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS share_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO share_settings (key, value) VALUES
  ('site_name', 'OhtoAi 文件站'),
  ('site_description', '文档、素材与归档，按文件夹整理。'),
  ('footer_text', '');

CREATE TABLE IF NOT EXISTS share_direct_links (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  node_id TEXT NOT NULL REFERENCES share_nodes(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  download_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_share_direct_links_node ON share_direct_links(node_id);

CREATE TABLE IF NOT EXISTS share_upload_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES share_nodes(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_share_upload_keys_parent ON share_upload_keys(parent_id);
