import type {
  AdminFolder,
  AdminFileCard,
  AdminStats,
  SiteSettings,
  Visibility,
} from '../../shared/types';
import { ApiError } from './http';

export interface NodeRow {
  id: string;
  parent_id: string | null;
  kind: 'folder' | 'file';
  name: string;
  description: string | null;
  visibility: Visibility;
  password_hash: string | null;
  object_key: string | null;
  size: number | null;
  content_type: string | null;
  etag: string | null;
  download_count: number;
  upload_key_id?: string | null;
  created_at: number;
  updated_at: number;
}

export interface ChildRow extends NodeRow {
  child_count: number;
  visible_child_count: number;
}

export interface FolderRow extends NodeRow {
  child_count: number;
}

const SITE_DEFAULTS: SiteSettings = {
  siteName: 'OhtoAi 文件站',
  siteDescription: '文档、素材与归档，按文件夹整理。',
  footerText: '',
};

export async function getSiteSettings(db: D1Database): Promise<SiteSettings> {
  const result = await db
    .prepare('SELECT key, value FROM share_settings')
    .all<{ key: string; value: string }>();

  const map = new Map(result.results.map((row) => [row.key, row.value]));
  return {
    siteName: map.get('site_name')?.trim() || SITE_DEFAULTS.siteName,
    siteDescription:
      map.get('site_description')?.trim() ?? SITE_DEFAULTS.siteDescription,
    footerText: map.get('footer_text')?.trim() ?? SITE_DEFAULTS.footerText,
  };
}

export async function getNode(db: D1Database, id: string): Promise<NodeRow | null> {
  return db.prepare('SELECT * FROM share_nodes WHERE id = ?').bind(id).first<NodeRow>();
}

export async function getNodeChain(
  db: D1Database,
  id: string,
): Promise<NodeRow[]> {
  const result = await db
    .prepare(
      `WITH RECURSIVE chain(
        id, parent_id, kind, name, description, visibility, password_hash,
        object_key, size, content_type, etag, download_count, created_at,
        updated_at, depth
      ) AS (
        SELECT id, parent_id, kind, name, description, visibility, password_hash,
               object_key, size, content_type, etag, download_count,
               created_at, updated_at, 0
        FROM share_nodes WHERE id = ?
        UNION ALL
        SELECT n.id, n.parent_id, n.kind, n.name, n.description, n.visibility,
               n.password_hash, n.object_key, n.size, n.content_type, n.etag,
               n.download_count, n.created_at, n.updated_at, chain.depth + 1
        FROM share_nodes n JOIN chain ON n.id = chain.parent_id
      )
      SELECT id, parent_id, kind, name, description, visibility, password_hash,
             object_key, size, content_type, etag, download_count, created_at,
             updated_at
      FROM chain ORDER BY depth DESC`,
    )
    .bind(id)
    .all<NodeRow>();
  return result.results;
}

export async function getChildNodes(
  db: D1Database,
  parentId: string | null,
): Promise<ChildRow[]> {
  const result = await db
    .prepare(
      `SELECT n.*,
        (SELECT COUNT(*) FROM share_nodes c WHERE c.parent_id = n.id) AS child_count,
        (SELECT COUNT(*) FROM share_nodes c
          WHERE c.parent_id = n.id
            AND (c.kind = 'file' OR c.visibility <> 'private')
        ) AS visible_child_count
       FROM share_nodes n
       WHERE IFNULL(n.parent_id, '') = ?
       ORDER BY CASE n.kind WHEN 'folder' THEN 0 ELSE 1 END,
                n.name COLLATE NOCASE ASC`,
    )
    .bind(parentId ?? '')
    .all<ChildRow>();
  return result.results;
}

export async function getFolderTree(db: D1Database): Promise<FolderRow[]> {
  const result = await db
    .prepare(
      `SELECT n.*,
        (SELECT COUNT(*) FROM share_nodes c WHERE c.parent_id = n.id) AS child_count
       FROM share_nodes n
       WHERE n.kind = 'folder'
       ORDER BY n.name COLLATE NOCASE ASC`,
    )
    .all<FolderRow>();
  return result.results;
}

export async function getStats(db: D1Database): Promise<AdminStats> {
  const row = await db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN kind = 'folder' THEN 1 ELSE 0 END), 0) AS folder_count,
        COALESCE(SUM(CASE WHEN kind = 'file' THEN 1 ELSE 0 END), 0) AS file_count,
        COALESCE(SUM(CASE WHEN kind = 'file' THEN size ELSE 0 END), 0) AS total_size,
        COALESCE(SUM(CASE WHEN kind = 'file' THEN download_count ELSE 0 END), 0) AS download_count
       FROM share_nodes`,
    )
    .first<{
      folder_count: number;
      file_count: number;
      total_size: number;
      download_count: number;
    }>();

  return {
    folderCount: Number(row?.folder_count ?? 0),
    fileCount: Number(row?.file_count ?? 0),
    totalSize: Number(row?.total_size ?? 0),
    downloadCount: Number(row?.download_count ?? 0),
  };
}

export async function getFolderOrThrow(
  db: D1Database,
  id: string,
): Promise<NodeRow> {
  const node = await getNode(db, id);
  if (!node || node.kind !== 'folder') {
    throw new ApiError(404, '文件夹不存在', 'NOT_FOUND');
  }
  return node;
}

export async function ensureParentFolder(
  db: D1Database,
  parentId: unknown,
): Promise<NodeRow | null> {
  if (parentId === 'root' || parentId === null || parentId === undefined) {
    return null;
  }
  if (typeof parentId !== 'string') {
    throw new ApiError(400, '父文件夹不合法', 'BAD_PARENT');
  }
  return getFolderOrThrow(db, parentId);
}

export async function nameExists(
  db: D1Database,
  parentId: string | null,
  name: string,
  excludeId?: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS hit FROM share_nodes
       WHERE IFNULL(parent_id, '') = ?
         AND LOWER(name) = LOWER(?)
         AND id <> ?
       LIMIT 1`,
    )
    .bind(parentId ?? '', name, excludeId ?? '')
    .first<{ hit: number }>();
  return Boolean(row);
}

function splitExtension(name: string): { base: string; extension: string } {
  const index = name.lastIndexOf('.');
  if (index <= 0 || index === name.length - 1) {
    return { base: name, extension: '' };
  }
  return { base: name.slice(0, index), extension: name.slice(index) };
}

export async function nextAvailableName(
  db: D1Database,
  parentId: string | null,
  desiredName: string,
  kind: 'folder' | 'file' = 'file',
): Promise<string> {
  const result = await db
    .prepare(`SELECT name FROM share_nodes WHERE IFNULL(parent_id, '') = ?`)
    .bind(parentId ?? '')
    .all<{ name: string }>();

  const existing = new Set(
    result.results.map((row) => row.name.toLowerCase()),
  );
  if (!existing.has(desiredName.toLowerCase())) return desiredName;

  const { base, extension } =
    kind === 'file'
      ? splitExtension(desiredName)
      : { base: desiredName, extension: '' };
  for (let index = 1; index < 10_000; index += 1) {
    const candidate = `${base} (${index})${extension}`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} (${Date.now()})${extension}`;
}

export interface NewNode {
  id: string;
  parentId: string | null;
  kind: 'folder' | 'file';
  name: string;
  description?: string | null;
  visibility?: Visibility;
  passwordHash?: string | null;
  objectKey?: string | null;
  size?: number | null;
  contentType?: string | null;
  etag?: string | null;
  uploadKeyId?: string | null;
}

export async function insertNode(
  db: D1Database,
  node: NewNode,
): Promise<NodeRow> {
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO share_nodes (
        id, parent_id, kind, name, description, visibility, password_hash,
        object_key, size, content_type, etag, upload_key_id, created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      node.id,
      node.parentId,
      node.kind,
      node.name,
      node.description ?? null,
      node.visibility ?? 'inherit',
      node.passwordHash ?? null,
      node.objectKey ?? null,
      node.size ?? null,
      node.contentType ?? null,
      node.etag ?? null,
      node.uploadKeyId ?? null,
      now,
      now,
    )
    .run();

  const created = await getNode(db, node.id);
  if (!created) {
    throw new ApiError(500, '写入文件记录失败', 'DB_ERROR');
  }
  return created;
}

export async function touchParent(
  db: D1Database,
  parentId: string | null,
): Promise<void> {
  if (!parentId) return;
  await db
    .prepare('UPDATE share_nodes SET updated_at = ? WHERE id = ? AND kind = ?')
    .bind(Date.now(), parentId, 'folder')
    .run();
}

export interface SubtreeNode {
  id: string;
  kind: 'folder' | 'file';
  object_key: string | null;
}

export async function getSubtree(
  db: D1Database,
  id: string,
): Promise<SubtreeNode[]> {
  const result = await db
    .prepare(
      `WITH RECURSIVE sub(id, kind, object_key) AS (
        SELECT id, kind, object_key FROM share_nodes WHERE id = ?
        UNION ALL
        SELECT n.id, n.kind, n.object_key
        FROM share_nodes n JOIN sub ON n.parent_id = sub.id
      )
      SELECT id, kind, object_key FROM sub`,
    )
    .bind(id)
    .all<SubtreeNode>();
  return result.results;
}

export async function deleteSubtree(
  db: D1Database,
  id: string,
): Promise<void> {
  await db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
        SELECT id FROM share_nodes WHERE id = ?
        UNION ALL
        SELECT n.id FROM share_nodes n JOIN sub ON n.parent_id = sub.id
      )
      DELETE FROM share_nodes WHERE id IN (SELECT id FROM sub)`,
    )
    .bind(id)
    .run();
}

export function toAdminFolder(row: NodeRow | FolderRow): AdminFolder {
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    description: row.description,
    visibility: row.visibility,
    hasPassword: Boolean(row.password_hash),
    updatedAt: row.updated_at,
  };
}

export function toAdminFileCard(row: NodeRow): AdminFileCard {
  return {
    kind: 'file',
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    description: row.description,
    size: Number(row.size ?? 0),
    contentType: row.content_type ?? 'application/octet-stream',
    updatedAt: row.updated_at,
    downloadCount: Number(row.download_count ?? 0),
  };
}