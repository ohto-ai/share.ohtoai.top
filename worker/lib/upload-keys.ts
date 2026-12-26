import type {
  AdminUploadKey,
  UploadKeyFolderInfo,
  UploadKeyMode,
} from '../../shared/types';
import { randomToken, sha256Hex } from './crypto';
import { getNodeChain, type NodeRow } from './db';

export const UPLOAD_KEY_PREFIX = 'sk_';
export const MAX_UPLOAD_KEY_TTL_MS = 366 * 24 * 60 * 60 * 1000;
export const MAX_UPLOAD_KEY_FILES = 1000;
export const MAX_UPLOAD_KEY_TOTAL_SIZE = 1024 * 1024 * 1024 * 1024;

export interface UploadKeyRow {
  id: string;
  key_hash: string;
  name: string;
  parent_id: string | null;
  mode: UploadKeyMode;
  expires_at: number;
  created_at: number;
  file_name: string | null;
  size: number | null;
  md5: string | null;
  sha1: string | null;
  sha256: string | null;
  max_files: number | null;
  max_total_size: number | null;
  allowed_extensions: string | null;
  allow_subfolders: number;
  used_files: number;
  used_bytes: number;
  completed_file_id: string | null;
  completed_at: number | null;
}

export function generateUploadKeySecret(): string {
  return `${UPLOAD_KEY_PREFIX}${randomToken(24)}`;
}

export async function hashUploadKey(secret: string): Promise<string> {
  return sha256Hex(secret);
}

export function isValidUploadKeyFormat(secret: string): boolean {
  return /^sk_[A-Za-z0-9_-]{16,96}$/.test(secret);
}

export function uploadKeyPath(secret: string): string {
  return `/upload?key=${encodeURIComponent(secret)}`;
}

export function parseAllowedExtensions(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const list = parsed.filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    return list.length > 0 ? list : null;
  } catch {
    return null;
  }
}

export function isExtensionAllowed(name: string, allowed: string[] | null): boolean {
  if (!allowed) return true;
  const lower = name.toLowerCase();
  const index = lower.lastIndexOf('.');
  const extension =
    index <= 0 || index === lower.length - 1 ? '' : lower.slice(index + 1);
  return extension.length > 0 && allowed.includes(extension);
}

export interface FolderTarget {
  id: string | null;
  name: string;
  path: string;
}

export async function resolveFolderTarget(
  db: D1Database,
  parentId: string | null,
): Promise<FolderTarget> {
  if (!parentId) {
    return { id: null, name: '全部文件', path: '全部文件' };
  }
  const chain = await getNodeChain(db, parentId);
  if (chain.length === 0) {
    return { id: parentId, name: '全部文件', path: '全部文件' };
  }
  const names = chain.map((node) => node.name);
  return {
    id: parentId,
    name: names[names.length - 1],
    path: `全部文件 / ${names.join(' / ')}`,
  };
}

export function isUploadKeyExpired(key: Pick<UploadKeyRow, 'expires_at'>): boolean {
  return key.expires_at <= Date.now();
}

export function toAdminUploadKey(
  row: UploadKeyRow,
  targetPath: string,
): AdminUploadKey {
  const expired = isUploadKeyExpired(row);
  const completed = row.mode === 'single' && row.used_files > 0;
  const exhausted =
    row.mode === 'single'
      ? completed
      : (row.max_files !== null && row.used_files >= row.max_files) ||
        (row.max_total_size !== null && row.used_bytes >= row.max_total_size);

  return {
    id: row.id,
    name: row.name,
    mode: row.mode,
    parentId: row.parent_id,
    targetPath,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    fileName: row.file_name,
    size: row.size,
    md5: row.md5,
    sha1: row.sha1,
    sha256: row.sha256,
    maxFiles: row.max_files,
    maxTotalSize: row.max_total_size,
    allowedExtensions: parseAllowedExtensions(row.allowed_extensions),
    allowSubfolders: Boolean(row.allow_subfolders),
    usedFiles: row.used_files,
    usedBytes: row.used_bytes,
    completed,
    expired,
    exhausted,
  };
}

export function isFolderAllowedForKey(
  key: UploadKeyRow,
  requestedParentId: string | null,
  node: NodeRow | null,
): boolean {
  if (requestedParentId === key.parent_id) return true;
  if (!node || node.kind !== 'folder') return false;
  return node.upload_key_id === key.id;
}

export function toUploadKeyFolder(node: NodeRow): UploadKeyFolderInfo {
  return {
    id: node.id,
    parentId: node.parent_id,
    name: node.name,
  };
}

export async function getUploadKeyById(
  db: D1Database,
  id: string,
): Promise<UploadKeyRow | null> {
  return db
    .prepare('SELECT * FROM share_upload_keys WHERE id = ?')
    .bind(id)
    .first<UploadKeyRow>();
}

export async function getUploadKeyBySecret(
  db: D1Database,
  secret: string,
): Promise<UploadKeyRow | null> {
  if (!isValidUploadKeyFormat(secret)) return null;
  const hash = await hashUploadKey(secret);
  return db
    .prepare('SELECT * FROM share_upload_keys WHERE key_hash = ?')
    .bind(hash)
    .first<UploadKeyRow>();
}
