import type { Context } from 'hono';
import type { AppContext } from '../env';
import type { Visibility } from '../../shared/types';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const INVALID_NAME_CHARS = /[/\\<>:"|?*]/;

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly extra?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    code?: string,
    extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '[::1]'
  );
}

export function isLocalRequest(url: string): boolean {
  try {
    return isLocalHostname(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * 本地 wrangler dev 会把请求 URL 重写为 wrangler.jsonc 中的自定义域名，
 * 因此不能只依赖 hostname。只有显式设置 DEV_MODE=true 且请求不来自
 * Cloudflare 边缘（无 CF-Ray）时才视为本地开发。
 */
export function isDevelopmentRequest(c: Context<AppContext>): boolean {
  return c.env.DEV_MODE === 'true' && !c.req.header('cf-ray');
}

export async function readJson(
  c: Context<AppContext>,
  maxBytes = 64 * 1024,
): Promise<Record<string, unknown>> {
  const length = Number(c.req.header('content-length') ?? 0);
  if (Number.isFinite(length) && length > maxBytes) {
    throw new ApiError(413, '请求内容过大', 'PAYLOAD_TOO_LARGE');
  }

  let value: unknown;
  try {
    value = await c.req.json();
  } catch {
    throw new ApiError(400, '请求格式错误', 'BAD_JSON');
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, '请求格式错误', 'BAD_JSON');
  }
  return value as Record<string, unknown>;
}

export function sanitizeName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError(400, '名称不能为空', 'BAD_NAME');
  }

  const name = value.trim().normalize('NFC');
  const length = Array.from(name).length;

  if (length === 0 || length > 120) {
    throw new ApiError(400, '名称长度需在 1 到 120 个字符之间', 'BAD_NAME');
  }
  if (name === '.' || name === '..') {
    throw new ApiError(400, '名称不合法', 'BAD_NAME');
  }
  if (INVALID_NAME_CHARS.test(name) || CONTROL_CHARS.test(name)) {
    throw new ApiError(400, '名称不能包含 / \\ < > : " | ? * 等字符', 'BAD_NAME');
  }
  if (name.endsWith('.')) {
    throw new ApiError(400, '名称不能以句点结尾', 'BAD_NAME');
  }
  return name;
}

export function sanitizeDescription(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new ApiError(400, '描述格式错误', 'BAD_DESCRIPTION');
  }
  const text = value.trim();
  if (text.length > 2000) {
    throw new ApiError(400, '描述不能超过 2000 个字符', 'BAD_DESCRIPTION');
  }
  return text.length > 0 ? text : null;
}

export function parseVisibility(value: unknown): Visibility {
  if (
    value === 'inherit' ||
    value === 'public' ||
    value === 'password' ||
    value === 'private'
  ) {
    return value;
  }
  throw new ApiError(400, '可见性设置不合法', 'BAD_VISIBILITY');
}

export function validatePassword(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError(400, '密码格式错误', 'BAD_PASSWORD');
  }
  const password = value.trim();
  const length = Array.from(password).length;
  if (length < 4 || length > 128) {
    throw new ApiError(400, '密码长度需在 4 到 128 个字符之间', 'BAD_PASSWORD');
  }
  return password;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export function parseNodeId(value: unknown): string {
  if (typeof value !== 'string' || !isUuid(value)) {
    throw new ApiError(404, '文件或文件夹不存在', 'NOT_FOUND');
  }
  return value;
}

export function getClientIp(c: Context<AppContext>): string {
  return c.req.header('cf-connecting-ip') ?? 'local';
}

export function contentDisposition(
  disposition: 'inline' | 'attachment',
  filename: string,
): string {
  const ascii = filename
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_')
    .slice(0, 180);
  const encoded = encodeURIComponent(filename)
    .replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${disposition}; filename="${ascii || 'download'}"; filename*=UTF-8''${encoded}`;
}

export function isCrossSiteMutation(c: Context<AppContext>): boolean {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return false;
  }

  const fetchSite = c.req.header('sec-fetch-site');
  if (fetchSite === 'cross-site') return true;

  const origin = c.req.header('origin');
  if (!origin) return false;

  try {
    const requestUrl = new URL(c.req.url);
    const originUrl = new URL(origin);
    if (originUrl.origin === requestUrl.origin) return false;

    // Vite dev proxy 与 Worker 的端口不同，本地开发时放行 localhost 之间的请求。
    if (
      isDevelopmentRequest(c) &&
      isLocalHostname(originUrl.hostname)
    ) {
      return false;
    }

    return !(
      isLocalHostname(requestUrl.hostname) &&
      isLocalHostname(originUrl.hostname)
    );
  } catch {
    return true;
  }
}