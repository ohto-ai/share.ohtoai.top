import { Hono, type Context } from 'hono';
import type {
  AdminBrowseResponse,
  AdminChild,
  AdminDirectLink,
  AdminFileCard,
  AdminFolder,
  AdminSession,
  AdminTreeResponse,
  AdminUploadKey,
  CreateDirectLinkResponse,
  CreateUploadKeyResponse,
  DeleteDirectLinkResponse,
  DeleteNodeResponse,
  DeleteUploadKeyResponse,
  DirectLinkListResponse,
  MoveNodeResponse,
  SiteSettings,
  UploadInitResponse,
  UploadKeyListResponse,
  UploadKeyMode,
  UploadedFileResponse,
} from '../../shared/types';
import type { AppContext } from '../env';
import {
  adminIdentityHasAccess,
  adminSession,
  clearAdminSession,
  getSessionSecret,
  issueSsoAdminSession,
  readAdminIdentity,
  requireAdmin,
} from '../lib/auth';
import { baseMimeType, detectContentType } from '../lib/content-types';
import { AI_SAMPLE_MAX_BYTES, generateNodeDescription } from '../lib/ai';
import {
  hashPassword,
  randomId,
  randomToken,
} from '../lib/crypto';
import {
  deleteSubtree,
  ensureParentFolder,
  getChildNodes,
  getFolderOrThrow,
  getFolderTree,
  getNode,
  getNodeChain,
  getSiteSettings,
  getStats,
  getSubtree,
  insertNode,
  nameExists,
  nextAvailableName,
  toAdminFileCard,
  toAdminFolder,
  touchParent,
} from '../lib/db';
import {
  isValidHash,
  normalizeHash,
  type HashAlgorithm,
} from '../lib/hashes';
import {
  ApiError,
  parseNodeId,
  parseVisibility,
  readJson,
  sanitizeDescription,
  sanitizeName,
  validatePassword,
} from '../lib/http';
import { toBreadcrumbs } from '../lib/grants';
import {
  beginSsoLogin,
  finishSsoLogin,
  ssoConfigured,
} from '../lib/sso';
import {
  generateUploadKeySecret,
  getUploadKeyById,
  hashUploadKey,
  MAX_UPLOAD_KEY_FILES,
  MAX_UPLOAD_KEY_TOTAL_SIZE,
  MAX_UPLOAD_KEY_TTL_MS,
  resolveFolderTarget,
  toAdminUploadKey,
  uploadKeyPath,
  type UploadKeyRow,
} from '../lib/upload-keys';
import {
  buildMultipartPlan,
  hasValidUploadKeyFields,
  MAX_FILE_SIZE,
  SINGLE_UPLOAD_LIMIT,
  signUploadToken,
  verifyUploadToken,
  type UploadTokenPayload,
} from '../lib/uploads';

const routes = new Hono<AppContext>();

// 退出不需要管理员身份，必须注册在 requireAdmin 之前。
routes.post('/logout', (c) => {
  clearAdminSession(c);
  return c.json({ ok: true });
});

// ohtoai SSO 登录：只负责证明身份，成功后签发本应用自己的管理会话 Cookie。
routes.get('/sso/login', async (c) => {
  if (!ssoConfigured(c.env)) {
    return c.redirect('/admin?sso_error=sso_not_configured', 302);
  }
  const returnTo = c.req.query('return_to') || '/admin';
  return beginSsoLogin(c.env, c.req.raw, returnTo, '/admin');
});

routes.get('/sso/callback', async (c) => {
  if (!ssoConfigured(c.env)) {
    return c.redirect('/admin?sso_error=sso_not_configured', 302);
  }

  const result = await finishSsoLogin(c.env, c.req.raw);
  if (!result.ok) {
    const response = c.redirect(
      `/admin?sso_error=${encodeURIComponent(result.error)}`,
      302,
    );
    for (const cookie of result.setCookies) {
      response.headers.append('Set-Cookie', cookie);
    }
    return response;
  }

  await issueSsoAdminSession(c, result.user, result.sessionExpiresAt);
  const response = c.redirect(result.returnTo || '/admin', 303);
  for (const cookie of result.setCookies) {
    response.headers.append('Set-Cookie', cookie);
  }
  return response;
});

routes.get('/sso/session', async (c) => {
  const identity = await readAdminIdentity(c);
  if (!identity) {
    return c.json({ authenticated: false, authorized: false });
  }
  const authorized = await adminIdentityHasAccess(c.env, identity);
  const session = await adminSession(identity);
  return c.json({
    authenticated: true,
    authorized,
    email: identity.email,
    name: identity.name ?? null,
    avatarUrl: session.avatarUrl,
  });
});

routes.use('*', requireAdmin);

function hasOwn(
  object: Record<string, unknown>,
  key: string,
): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function rootFolder(): AdminFolder {
  return {
    id: 'root',
    parentId: null,
    name: '全部文件',
    description: null,
    visibility: 'public',
    hasPassword: false,
    updatedAt: 0,
  };
}

routes.get('/session', async (c) => {
  const payload: AdminSession = await adminSession(c.get('admin'));
  return c.json(payload);
});

routes.get('/tree', async (c) => {
  const [folders, stats] = await Promise.all([
    getFolderTree(c.env.DB),
    getStats(c.env.DB),
  ]);
  const payload: AdminTreeResponse = {
    folders: folders.map(toAdminFolder),
    stats,
  };
  return c.json(payload);
});

routes.get('/folders/:id', async (c) => {
  const id = c.req.param('id');
  let folder: AdminFolder;
  let breadcrumbs: { id: string; name: string }[] = [];
  let parentId: string | null = null;

  if (id === 'root') {
    folder = rootFolder();
  } else {
    const node = await getFolderOrThrow(c.env.DB, parseNodeId(id));
    const chain = await getNodeChain(c.env.DB, node.id);
    folder = toAdminFolder(node);
    breadcrumbs = toBreadcrumbs(chain.slice(0, -1));
    parentId = node.id;
  }

  const rows = await getChildNodes(c.env.DB, parentId);
  const children: AdminChild[] = rows.map((row) => {
    if (row.kind === 'folder') {
      return {
        ...toAdminFolder(row),
        kind: 'folder',
        childCount: Number(row.child_count ?? 0),
      };
    }
    return toAdminFileCard(row);
  });

  const payload: AdminBrowseResponse = { folder, breadcrumbs, children };
  return c.json(payload);
});

routes.post('/folders', async (c) => {
  const body = await readJson(c);
  const parent = await ensureParentFolder(c.env.DB, body.parentId);
  const name = sanitizeName(body.name);
  const description = hasOwn(body, 'description')
    ? sanitizeDescription(body.description)
    : null;
  const visibility = hasOwn(body, 'visibility')
    ? parseVisibility(body.visibility)
    : 'inherit';

  const parentId = parent?.id ?? null;
  if (await nameExists(c.env.DB, parentId, name)) {
    throw new ApiError(409, '同级下已存在同名项目', 'NAME_EXISTS');
  }

  let passwordHash: string | null = null;
  if (visibility === 'password') {
    passwordHash = await hashPassword(validatePassword(body.password));
  }

  const node = await insertNode(c.env.DB, {
    id: randomId(),
    parentId,
    kind: 'folder',
    name,
    description,
    visibility,
    passwordHash,
  });
  await touchParent(c.env.DB, parentId);

  return c.json({ folder: toAdminFolder(node) });
});

routes.patch('/folders/:id', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const current = await getFolderOrThrow(c.env.DB, id);
  const body = await readJson(c);

  let name = current.name;
  if (hasOwn(body, 'name')) {
    name = sanitizeName(body.name);
    if (await nameExists(c.env.DB, current.parent_id, name, id)) {
      throw new ApiError(409, '同级下已存在同名项目', 'NAME_EXISTS');
    }
  }

  let description = current.description;
  if (hasOwn(body, 'description')) {
    description = sanitizeDescription(body.description);
  }

  let visibility = current.visibility;
  if (hasOwn(body, 'visibility')) {
    visibility = parseVisibility(body.visibility);
  }

  let passwordHash = current.password_hash;
  if (visibility !== 'password') {
    passwordHash = null;
  } else if (hasOwn(body, 'password')) {
    if (body.password === null || body.password === '') {
      passwordHash = null;
    } else {
      passwordHash = await hashPassword(validatePassword(body.password));
    }
  }

  if (visibility === 'password' && !passwordHash) {
    throw new ApiError(
      400,
      '密码可见的文件夹必须设置访问密码',
      'PASSWORD_REQUIRED',
    );
  }

  await c.env.DB.prepare(
    `UPDATE share_nodes
     SET name = ?, description = ?, visibility = ?, password_hash = ?,
         updated_at = ?
     WHERE id = ?`,
  )
    .bind(name, description, visibility, passwordHash, Date.now(), id)
    .run();

  const updated = await getFolderOrThrow(c.env.DB, id);
  return c.json({ folder: toAdminFolder(updated) });
});

routes.patch('/files/:id', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const current = await getNode(c.env.DB, id);
  if (!current || current.kind !== 'file') {
    throw new ApiError(404, '文件不存在', 'NOT_FOUND');
  }
  const body = await readJson(c);

  let name = current.name;
  if (hasOwn(body, 'name')) {
    name = sanitizeName(body.name);
    if (await nameExists(c.env.DB, current.parent_id, name, id)) {
      throw new ApiError(409, '同级下已存在同名项目', 'NAME_EXISTS');
    }
  }

  let description = current.description;
  if (hasOwn(body, 'description')) {
    description = sanitizeDescription(body.description);
  }

  await c.env.DB.prepare(
    'UPDATE share_nodes SET name = ?, description = ?, updated_at = ? WHERE id = ?',
  )
    .bind(name, description, Date.now(), id)
    .run();

  const updated = await getNode(c.env.DB, id);
  if (!updated) {
    throw new ApiError(500, '读取文件记录失败', 'DB_ERROR');
  }
  return c.json({ file: toAdminFileCard(updated) });
});

// 这些 MIME 类型按文本处理（HTML 除外：源码噪声大，不适合直接交给模型概括）。
const AI_TEXT_MIME_TYPES = new Set([
  'application/json',
  'application/x-ndjson',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
]);

function isAiTextContentType(contentType: string | null): boolean {
  const mime = baseMimeType(contentType ?? 'application/octet-stream');
  if (mime === 'text/html') return false;
  return mime.startsWith('text/') || AI_TEXT_MIME_TYPES.has(mime);
}

// AI 生成文件 / 文件夹说明（Workers AI，按 Neurons 计费）：只返回建议、不写库，
// 管理员确认后通过 PATCH /files/:id 或 /folders/:id 保存。
routes.post('/nodes/:id/ai-description', async (c) => {
  if (!c.env.AI) {
    throw new ApiError(
      503,
      '服务端未配置 Workers AI 绑定（wrangler.jsonc 的 ai.binding = "AI"）',
      'AI_NOT_CONFIGURED',
    );
  }
  const id = parseNodeId(c.req.param('id'));
  const node = await getNode(c.env.DB, id);
  if (!node) {
    throw new ApiError(404, '文件或文件夹不存在', 'NOT_FOUND');
  }

  let input: Parameters<typeof generateNodeDescription>[1];
  if (node.kind === 'folder') {
    const children = await getChildNodes(c.env.DB, node.id);
    if (children.length === 0) {
      throw new ApiError(400, '空文件夹没有内容可供概括', 'EMPTY_FOLDER');
    }
    input = {
      kind: 'folder',
      name: node.name,
      children: children.map((child) => (child.kind === 'folder' ? `${child.name}/` : child.name)),
    };
  } else {
    if (!isAiTextContentType(node.content_type)) {
      throw new ApiError(
        400,
        '仅支持纯文本、Markdown、代码、JSON、XML 等文本类文件生成说明',
        'UNSUPPORTED_FILE',
      );
    }
    if (!node.object_key) {
      throw new ApiError(404, '文件内容不存在', 'NOT_FOUND');
    }
    const object = await c.env.BUCKET.get(node.object_key, {
      range: { offset: 0, length: AI_SAMPLE_MAX_BYTES },
    });
    if (!object) {
      throw new ApiError(404, '文件内容不存在', 'NOT_FOUND');
    }
    input = { kind: 'file', name: node.name, content: await object.text() };
  }

  try {
    const description = await generateNodeDescription(c.env.AI, input);
    return c.json({ description });
  } catch (error) {
    console.error('AI description failed', error);
    throw new ApiError(502, 'AI 生成说明失败，请稍后再试', 'AI_FAILED');
  }
});

interface DirectLinkRow {
  id: string;
  token: string;
  node_id: string;
  created_at: number;
  expires_at: number | null;
  download_count: number;
}

const MAX_DIRECT_LINK_TTL_MS = 10 * 365 * 24 * 60 * 60 * 1000;

function toAdminDirectLink(row: DirectLinkRow): AdminDirectLink {
  return {
    id: row.id,
    nodeId: row.node_id,
    token: row.token,
    path: `/d/${row.token}`,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    downloadCount: Number(row.download_count ?? 0),
    expired: row.expires_at !== null && row.expires_at <= Date.now(),
  };
}

routes.get('/files/:id/direct-links', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const file = await getNode(c.env.DB, id);
  if (!file || file.kind !== 'file') {
    throw new ApiError(404, '文件不存在', 'NOT_FOUND');
  }

  const result = await c.env.DB.prepare(
    'SELECT * FROM share_direct_links WHERE node_id = ? ORDER BY created_at DESC',
  )
    .bind(id)
    .all<DirectLinkRow>();

  const payload: DirectLinkListResponse = {
    links: result.results.map(toAdminDirectLink),
  };
  return c.json(payload);
});

routes.post('/files/:id/direct-links', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const file = await getNode(c.env.DB, id);
  if (!file || file.kind !== 'file') {
    throw new ApiError(404, '文件不存在', 'NOT_FOUND');
  }

  const body = await readJson(c, 4 * 1024);
  const now = Date.now();
  let expiresAt: number | null = null;
  if (
    hasOwn(body, 'expiresAt') &&
    body.expiresAt !== null &&
    body.expiresAt !== undefined
  ) {
    const value = Number(body.expiresAt);
    if (!Number.isSafeInteger(value) || value <= now) {
      throw new ApiError(400, '有效期必须晚于当前时间', 'BAD_EXPIRY');
    }
    if (value > now + MAX_DIRECT_LINK_TTL_MS) {
      throw new ApiError(400, '直链有效期不能超过 10 年', 'BAD_EXPIRY');
    }
    expiresAt = value;
  }

  const row: DirectLinkRow = {
    id: randomId(),
    token: randomToken(18),
    node_id: id,
    created_at: now,
    expires_at: expiresAt,
    download_count: 0,
  };

  await c.env.DB.prepare(
    `INSERT INTO share_direct_links (id, token, node_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(
      row.id,
      row.token,
      row.node_id,
      row.created_at,
      row.expires_at,
    )
    .run();

  const payload: CreateDirectLinkResponse = {
    link: toAdminDirectLink(row),
  };
  return c.json(payload);
});

routes.delete('/direct-links/:id', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const result = await c.env.DB.prepare(
    'DELETE FROM share_direct_links WHERE id = ?',
  )
    .bind(id)
    .run();
  if (!result.meta.changes) {
    throw new ApiError(404, '直链不存在', 'NOT_FOUND');
  }
  const payload: DeleteDirectLinkResponse = { ok: true };
  return c.json(payload);
});

function parseUploadKeyName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError(400, '密钥名称不能为空', 'BAD_UPLOAD_KEY');
  }
  const name = value.trim();
  if (
    name.length < 1 ||
    name.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(name)
  ) {
    throw new ApiError(
      400,
      '密钥名称长度需在 1 到 80 个字符之间',
      'BAD_UPLOAD_KEY',
    );
  }
  return name;
}

function parseOptionalHashValue(
  value: unknown,
  algorithm: HashAlgorithm,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new ApiError(
      400,
      `${algorithm.toUpperCase()} 格式不正确`,
      'BAD_HASH',
    );
  }
  const normalized = normalizeHash(value);
  if (!normalized) return null;
  if (!isValidHash(normalized, algorithm)) {
    const length = algorithm === 'md5' ? 32 : algorithm === 'sha1' ? 40 : 64;
    throw new ApiError(
      400,
      `${algorithm.toUpperCase()} 必须是 ${length} 位十六进制字符串`,
      'BAD_HASH',
    );
  }
  return normalized;
}

function parseOptionalInteger(
  value: unknown,
  label: string,
  min: number,
  max: number,
): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new ApiError(400, `${label}不合法`, 'BAD_UPLOAD_KEY');
  }
  return num;
}

function parseAllowedExtensionsInput(value: unknown): string[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value)) {
    throw new ApiError(400, '允许的后缀格式不正确', 'BAD_UPLOAD_KEY');
  }
  const set = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'string') {
      throw new ApiError(400, '允许的后缀格式不正确', 'BAD_UPLOAD_KEY');
    }
    let extension = raw.trim().toLowerCase();
    if (extension.startsWith('.')) extension = extension.slice(1);
    if (!extension) continue;
    if (!/^[a-z0-9][a-z0-9_+-]{0,19}$/.test(extension)) {
      throw new ApiError(
        400,
        `后缀「${raw}」不合法`,
        'BAD_UPLOAD_KEY',
      );
    }
    set.add(extension);
    if (set.size > 100) {
      throw new ApiError(400, '允许的后缀不能超过 100 个', 'BAD_UPLOAD_KEY');
    }
  }
  return set.size > 0 ? [...set] : null;
}

routes.get('/upload-keys', async (c) => {
  const result = await c.env.DB.prepare(
    'SELECT * FROM share_upload_keys ORDER BY created_at DESC',
  ).all<UploadKeyRow>();

  const targetPaths = new Map<string | null, string>();
  const keys: AdminUploadKey[] = [];
  for (const row of result.results) {
    let targetPath = targetPaths.get(row.parent_id);
    if (targetPath === undefined) {
      targetPath = (await resolveFolderTarget(c.env.DB, row.parent_id)).path;
      targetPaths.set(row.parent_id, targetPath);
    }
    keys.push(toAdminUploadKey(row, targetPath));
  }

  const payload: UploadKeyListResponse = { keys };
  return c.json(payload);
});

routes.post('/upload-keys', async (c) => {
  const body = await readJson(c, 16 * 1024);
  const name = parseUploadKeyName(body.name);
  const parent = await ensureParentFolder(c.env.DB, body.parentId);

  if (body.mode !== 'single' && body.mode !== 'multi') {
    throw new ApiError(400, '上传密钥类型不合法', 'BAD_UPLOAD_KEY');
  }
  const mode: UploadKeyMode = body.mode;

  const now = Date.now();
  const expiresAt = Number(body.expiresAt);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) {
    throw new ApiError(400, '有效期必须晚于当前时间', 'BAD_EXPIRY');
  }
  if (expiresAt > now + MAX_UPLOAD_KEY_TTL_MS) {
    throw new ApiError(400, '有效期不能超过 366 天', 'BAD_EXPIRY');
  }

  let fileName: string | null = null;
  let size: number | null = null;
  let md5: string | null = null;
  let sha1: string | null = null;
  let sha256: string | null = null;
  let maxFiles: number | null = null;
  let maxTotalSize: number | null = null;
  let allowedExtensions: string[] | null = null;
  let allowSubfolders = false;

  if (mode === 'single') {
    if (
      body.fileName !== undefined &&
      body.fileName !== null &&
      body.fileName !== ''
    ) {
      fileName = sanitizeName(body.fileName);
    }
    size = parseOptionalInteger(body.size, '文件大小', 0, MAX_FILE_SIZE);
    md5 = parseOptionalHashValue(body.md5, 'md5');
    sha1 = parseOptionalHashValue(body.sha1, 'sha1');
    sha256 = parseOptionalHashValue(body.sha256, 'sha256');
  } else {
    maxFiles = parseOptionalInteger(
      body.maxFiles,
      '最大文件数',
      1,
      MAX_UPLOAD_KEY_FILES,
    );
    maxTotalSize = parseOptionalInteger(
      body.maxTotalSize,
      '总大小上限',
      1,
      MAX_UPLOAD_KEY_TOTAL_SIZE,
    );
    allowedExtensions = parseAllowedExtensionsInput(body.allowedExtensions);
    if (hasOwn(body, 'allowSubfolders')) {
      if (typeof body.allowSubfolders !== 'boolean') {
        throw new ApiError(
          400,
          '是否允许创建子文件夹设置不合法',
          'BAD_UPLOAD_KEY',
        );
      }
      allowSubfolders = body.allowSubfolders;
    }
  }

  const id = randomId();
  const secret = generateUploadKeySecret();
  const keyHash = await hashUploadKey(secret);
  const createdAt = Date.now();

  await c.env.DB.prepare(
    `INSERT INTO share_upload_keys (
       id, key_hash, name, parent_id, mode, expires_at, created_at,
       file_name, size, md5, sha1, sha256,
       max_files, max_total_size, allowed_extensions, allow_subfolders
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      keyHash,
      name,
      parent?.id ?? null,
      mode,
      expiresAt,
      createdAt,
      fileName,
      size,
      md5,
      sha1,
      sha256,
      maxFiles,
      maxTotalSize,
      allowedExtensions ? JSON.stringify(allowedExtensions) : null,
      allowSubfolders ? 1 : 0,
    )
    .run();

  const row = await getUploadKeyById(c.env.DB, id);
  if (!row) {
    throw new ApiError(500, '创建上传密钥失败', 'DB_ERROR');
  }
  const target = await resolveFolderTarget(c.env.DB, row.parent_id);
  const payload: CreateUploadKeyResponse = {
    uploadKey: toAdminUploadKey(row, target.path),
    secret,
    path: uploadKeyPath(secret),
  };
  return c.json(payload);
});

routes.delete('/upload-keys/:id', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const result = await c.env.DB.prepare(
    'DELETE FROM share_upload_keys WHERE id = ?',
  )
    .bind(id)
    .run();
  if (!result.meta.changes) {
    throw new ApiError(404, '上传密钥不存在', 'NOT_FOUND');
  }
  const payload: DeleteUploadKeyResponse = { ok: true };
  return c.json(payload);
});

routes.post('/nodes/:id/move', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const node = await getNode(c.env.DB, id);
  if (!node) {
    throw new ApiError(404, '文件或文件夹不存在', 'NOT_FOUND');
  }

  const body = await readJson(c);
  const targetInput = body.parentId;
  if (targetInput !== 'root' && typeof targetInput !== 'string') {
    throw new ApiError(400, '目标文件夹不合法', 'BAD_PARENT');
  }

  const targetParent = await ensureParentFolder(c.env.DB, targetInput);
  const targetParentId = targetParent?.id ?? null;

  if (targetParentId === node.parent_id) {
    const payload: MoveNodeResponse = {
      ok: true,
      moved: false,
      node: {
        id: node.id,
        parentId: node.parent_id,
        name: node.name,
        kind: node.kind,
      },
    };
    return c.json(payload);
  }

  if (node.kind === 'folder') {
    if (targetParentId === node.id) {
      throw new ApiError(
        400,
        '不能把文件夹移动到自身',
        'INVALID_MOVE_TARGET',
      );
    }
    if (targetParentId) {
      const targetChain = await getNodeChain(
        c.env.DB,
        targetParentId,
      );
      if (targetChain.some((ancestor) => ancestor.id === node.id)) {
        throw new ApiError(
          400,
          '不能把文件夹移动到它自己的子文件夹中',
          'INVALID_MOVE_TARGET',
        );
      }
    }
  }

  const targetName = await nextAvailableName(
    c.env.DB,
    targetParentId,
    node.name,
    node.kind,
  );

  try {
    await c.env.DB.prepare(
      'UPDATE share_nodes SET parent_id = ?, name = ?, updated_at = ? WHERE id = ?',
    )
      .bind(targetParentId, targetName, Date.now(), id)
      .run();
  } catch (error) {
    if (isUniqueError(error)) {
      throw new ApiError(
        409,
        '目标位置已存在同名项目，请重试',
        'NAME_EXISTS',
      );
    }
    throw error;
  }

  await Promise.all([
    touchParent(c.env.DB, node.parent_id),
    touchParent(c.env.DB, targetParentId),
  ]);

  const updated = await getNode(c.env.DB, id);
  if (!updated) {
    throw new ApiError(500, '读取移动后的记录失败', 'DB_ERROR');
  }

  const payload: MoveNodeResponse = {
    ok: true,
    moved: true,
    node: {
      id: updated.id,
      parentId: updated.parent_id,
      name: updated.name,
      kind: updated.kind,
    },
  };
  return c.json(payload);
});

routes.delete('/nodes/:id', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const node = await getNode(c.env.DB, id);
  if (!node) {
    throw new ApiError(404, '文件或文件夹不存在', 'NOT_FOUND');
  }

  if (node.kind === 'file') {
    if (node.object_key) {
      await c.env.BUCKET.delete(node.object_key);
    }
    await c.env.DB.prepare('DELETE FROM share_direct_links WHERE node_id = ?')
      .bind(id)
      .run();
    await c.env.DB.prepare('DELETE FROM share_nodes WHERE id = ?').bind(id).run();
    await touchParent(c.env.DB, node.parent_id);
    const payload: DeleteNodeResponse = {
      ok: true,
      deletedFiles: 1,
      deletedFolders: 0,
    };
    return c.json(payload);
  }

  const subtree = await getSubtree(c.env.DB, id);
  const keys = subtree
    .filter((item) => item.kind === 'file' && item.object_key)
    .map((item) => item.object_key as string);

  for (let index = 0; index < keys.length; index += 500) {
    await c.env.BUCKET.delete(keys.slice(index, index + 500));
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `WITH RECURSIVE sub(id) AS (
        SELECT id FROM share_nodes WHERE id = ?
        UNION ALL
        SELECT n.id FROM share_nodes n JOIN sub ON n.parent_id = sub.id
      )
      DELETE FROM share_direct_links WHERE node_id IN (SELECT id FROM sub)`,
    ).bind(id),
    c.env.DB.prepare(
      `WITH RECURSIVE sub(id) AS (
        SELECT id FROM share_nodes WHERE id = ?
        UNION ALL
        SELECT n.id FROM share_nodes n JOIN sub ON n.parent_id = sub.id
      )
      DELETE FROM share_upload_keys WHERE parent_id IN (SELECT id FROM sub)`,
    ).bind(id),
  ]);

  await deleteSubtree(c.env.DB, id);
  await touchParent(c.env.DB, node.parent_id);

  const payload: DeleteNodeResponse = {
    ok: true,
    deletedFiles: subtree.filter((item) => item.kind === 'file').length,
    deletedFolders: subtree.filter((item) => item.kind === 'folder').length,
  };
  return c.json(payload);
});

routes.get('/settings', async (c) => {
  return c.json(await getSiteSettings(c.env.DB));
});

routes.patch('/settings', async (c) => {
  const body = await readJson(c);
  const statements: D1PreparedStatement[] = [];

  const updates: { key: string; value: string }[] = [];

  if (hasOwn(body, 'siteName')) {
    if (typeof body.siteName !== 'string') {
      throw new ApiError(400, '站点名称格式错误', 'BAD_SETTINGS');
    }
    const name = body.siteName.trim();
    if (name.length < 1 || name.length > 60) {
      throw new ApiError(400, '站点名称长度需在 1 到 60 个字符之间', 'BAD_SETTINGS');
    }
    updates.push({ key: 'site_name', value: name });
  }

  if (hasOwn(body, 'siteDescription')) {
    if (typeof body.siteDescription !== 'string') {
      throw new ApiError(400, '站点描述格式错误', 'BAD_SETTINGS');
    }
    const description = body.siteDescription.trim();
    if (description.length > 240) {
      throw new ApiError(400, '站点描述不能超过 240 个字符', 'BAD_SETTINGS');
    }
    updates.push({ key: 'site_description', value: description });
  }

  if (hasOwn(body, 'footerText')) {
    if (typeof body.footerText !== 'string') {
      throw new ApiError(400, '页脚文字格式错误', 'BAD_SETTINGS');
    }
    const footer = body.footerText.trim();
    if (footer.length > 160) {
      throw new ApiError(400, '页脚文字不能超过 160 个字符', 'BAD_SETTINGS');
    }
    updates.push({ key: 'footer_text', value: footer });
  }

  for (const update of updates) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO share_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      ).bind(update.key, update.value),
    );
  }

  if (statements.length > 0) {
    await c.env.DB.batch(statements);
  }

  const payload: SiteSettings = await getSiteSettings(c.env.DB);
  return c.json(payload);
});

function validUploadKey(payload: UploadTokenPayload): boolean {
  return payload.scope === 'admin' && hasValidUploadKeyFields(payload);
}

async function assertParentAvailable(
  c: Context<AppContext>,
  parentId: string | null,
): Promise<void> {
  if (!parentId) return;
  const parent = await c.env.DB.prepare(
    'SELECT id, kind FROM share_nodes WHERE id = ?',
  )
    .bind(parentId)
    .first<{ id: string; kind: string }>();
  if (!parent || parent.kind !== 'folder') {
    throw new ApiError(400, '目标文件夹已不存在', 'PARENT_NOT_FOUND');
  }
}

function isUniqueError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /UNIQUE constraint failed/i.test(error.message)
  );
}

async function finalizeUpload(
  c: Context<AppContext>,
  payload: UploadTokenPayload,
  object: R2Object,
): Promise<AdminFileCard> {
  const existing = await getNode(c.env.DB, payload.fileId);
  if (existing) {
    if (existing.kind !== 'file' || existing.object_key !== payload.key) {
      throw new ApiError(409, '上传记录冲突', 'UPLOAD_CONFLICT');
    }
    return toAdminFileCard(existing);
  }

  await assertParentAvailable(c, payload.parentId);

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const name = await nextAvailableName(
      c.env.DB,
      payload.parentId,
      payload.name,
    );
    try {
      const node = await insertNode(c.env.DB, {
        id: payload.fileId,
        parentId: payload.parentId,
        kind: 'file',
        name,
        objectKey: payload.key,
        size: object.size,
        contentType: payload.contentType,
        etag: object.etag,
      });
      await touchParent(c.env.DB, payload.parentId).catch(() => undefined);
      return toAdminFileCard(node);
    } catch (error) {
      lastError = error;
      if (!isUniqueError(error)) break;
    }
  }

  await c.env.BUCKET.delete(payload.key).catch(() => undefined);
  console.error('Failed to finalize upload', lastError);
  throw new ApiError(500, '保存文件记录失败，请重试', 'DB_ERROR');
}

routes.post('/uploads', async (c) => {
  const secret = getSessionSecret(c.env);
  const body = await readJson(c, 16 * 1024);
  const parent = await ensureParentFolder(c.env.DB, body.parentId);
  const name = sanitizeName(body.name);
  const size = Number(body.size);

  if (!Number.isSafeInteger(size) || size < 0) {
    throw new ApiError(400, '文件大小不合法', 'BAD_SIZE');
  }
  if (size > MAX_FILE_SIZE) {
    throw new ApiError(413, '文件超过 100 GiB 上限', 'FILE_TOO_LARGE');
  }

  const contentType = detectContentType(
    name,
    typeof body.contentType === 'string' ? body.contentType : null,
  );
  const fileId = randomId();
  const key = `files/${fileId}`;
  const parentId = parent?.id ?? null;

  if (size <= SINGLE_UPLOAD_LIMIT) {
    const token = await signUploadToken(
      {
        exp: Date.now() + 2 * 60 * 60 * 1000,
        scope: 'admin',
        mode: 'single',
        fileId,
        key,
        parentId,
        name,
        size,
        contentType,
      },
      secret,
    );
    const payload: UploadInitResponse = {
      mode: 'single',
      token,
      partSize: 0,
      partCount: 1,
    };
    return c.json(payload);
  }

  let plan: { partSize: number; partCount: number };
  try {
    plan = buildMultipartPlan(size);
  } catch {
    throw new ApiError(413, '文件超过 100 GiB 上限', 'FILE_TOO_LARGE');
  }

  const multipart = await c.env.BUCKET.createMultipartUpload(key, {
    httpMetadata: { contentType },
  });

  const token = await signUploadToken(
    {
      exp: Date.now() + 24 * 60 * 60 * 1000,
      scope: 'admin',
      mode: 'multipart',
      fileId,
      key,
      parentId,
      name,
      size,
      contentType,
      uploadId: multipart.uploadId,
      partSize: plan.partSize,
      partCount: plan.partCount,
    },
    secret,
  );

  const payload: UploadInitResponse = {
    mode: 'multipart',
    token,
    partSize: plan.partSize,
    partCount: plan.partCount,
  };
  return c.json(payload);
});

routes.put('/uploads/single', async (c) => {
  const secret = getSessionSecret(c.env);
  const token = c.req.header('x-upload-token');
  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const payload = await verifyUploadToken(token, secret);
  if (!payload || payload.mode !== 'single' || !validUploadKey(payload)) {
    throw new ApiError(401, '上传凭证无效或已过期', 'UPLOAD_TOKEN_INVALID');
  }

  const contentLength = c.req.header('content-length');
  if (contentLength !== undefined && Number(contentLength) > SINGLE_UPLOAD_LIMIT) {
    throw new ApiError(413, '小文件直传请求过大', 'FILE_TOO_LARGE');
  }

  await assertParentAvailable(c, payload.parentId);

  const object = await c.env.BUCKET.put(
    payload.key,
    c.req.raw.body ?? new Uint8Array(0),
    {
      httpMetadata: { contentType: payload.contentType },
    },
  );
  if (!object) {
    throw new ApiError(500, '写入 R2 失败', 'STORAGE_ERROR');
  }

  const file = await finalizeUpload(c, payload, object);
  const response: UploadedFileResponse = { file };
  return c.json(response);
});

routes.put('/uploads/part', async (c) => {
  const secret = getSessionSecret(c.env);
  const token = c.req.header('x-upload-token');
  const partNumber = Number(c.req.header('x-part-number'));

  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const payload = await verifyUploadToken(token, secret);
  if (
    !payload ||
    payload.mode !== 'multipart' ||
    !validUploadKey(payload) ||
    !payload.uploadId ||
    !payload.partSize ||
    !payload.partCount
  ) {
    throw new ApiError(401, '上传凭证无效或已过期', 'UPLOAD_TOKEN_INVALID');
  }

  if (
    !Number.isInteger(partNumber) ||
    partNumber < 1 ||
    partNumber > payload.partCount
  ) {
    throw new ApiError(400, '分片编号不合法', 'BAD_PART_NUMBER');
  }

  const contentLength = c.req.header('content-length');
  if (contentLength !== undefined && Number(contentLength) > payload.partSize) {
    throw new ApiError(413, '分片大小超过限制', 'PART_TOO_LARGE');
  }
  if (!c.req.raw.body) {
    throw new ApiError(400, '分片内容为空', 'EMPTY_PART');
  }

  const multipart = c.env.BUCKET.resumeMultipartUpload(
    payload.key,
    payload.uploadId,
  );

  try {
    const part = await multipart.uploadPart(partNumber, c.req.raw.body);
    return c.json({ partNumber: part.partNumber, etag: part.etag });
  } catch (error) {
    console.error('uploadPart failed', error);
    throw new ApiError(400, '分片上传失败，请重试', 'UPLOAD_PART_FAILED');
  }
});

routes.post('/uploads/complete', async (c) => {
  const secret = getSessionSecret(c.env);
  const token = c.req.header('x-upload-token');
  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const payload = await verifyUploadToken(token, secret);
  if (
    !payload ||
    payload.mode !== 'multipart' ||
    !validUploadKey(payload) ||
    !payload.uploadId ||
    !payload.partCount
  ) {
    throw new ApiError(401, '上传凭证无效或已过期', 'UPLOAD_TOKEN_INVALID');
  }

  const body = await readJson(c, 2 * 1024 * 1024);
  if (!Array.isArray(body.parts)) {
    throw new ApiError(400, '分片列表不合法', 'BAD_PARTS');
  }
  if (body.parts.length !== payload.partCount) {
    throw new ApiError(400, '分片数量不完整', 'BAD_PARTS');
  }

  const seen = new Set<number>();
  const parts: R2UploadedPart[] = [];

  for (const raw of body.parts) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, '分片列表不合法', 'BAD_PARTS');
    }
    const item = raw as Record<string, unknown>;
    const partNumber = Number(item.partNumber);
    const etag = item.etag;

    if (
      !Number.isInteger(partNumber) ||
      partNumber < 1 ||
      partNumber > payload.partCount ||
      seen.has(partNumber) ||
      typeof etag !== 'string' ||
      etag.length < 1 ||
      etag.length > 200
    ) {
      throw new ApiError(400, '分片列表不合法', 'BAD_PARTS');
    }

    seen.add(partNumber);
    parts.push({ partNumber, etag });
  }

  parts.sort((a, b) => a.partNumber - b.partNumber);

  await assertParentAvailable(c, payload.parentId);

  const multipart = c.env.BUCKET.resumeMultipartUpload(
    payload.key,
    payload.uploadId,
  );

  let object: R2Object;
  try {
    object = await multipart.complete(parts);
  } catch (error) {
    // complete 请求成功但响应丢失时，客户端重试会再次进入这里。
    // 如果文件记录已经写入，直接返回已完成的文件。
    const existing = await getNode(c.env.DB, payload.fileId);
    if (
      existing &&
      existing.kind === 'file' &&
      existing.object_key === payload.key
    ) {
      const file = toAdminFileCard(existing);
      const response: UploadedFileResponse = { file };
      return c.json(response);
    }
    console.error('completeMultipartUpload failed', error);
    throw new ApiError(400, '合并分片失败，请重新上传', 'COMPLETE_FAILED');
  }

  const file = await finalizeUpload(c, payload, object);
  const response: UploadedFileResponse = { file };
  return c.json(response);
});

routes.post('/uploads/abort', async (c) => {
  const secret = getSessionSecret(c.env);
  const token = c.req.header('x-upload-token');
  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const payload = await verifyUploadToken(token, secret);
  if (
    !payload ||
    payload.mode !== 'multipart' ||
    !payload.uploadId ||
    !validUploadKey(payload)
  ) {
    throw new ApiError(400, '上传凭证无效', 'UPLOAD_TOKEN_INVALID');
  }

  try {
    await c.env.BUCKET.resumeMultipartUpload(
      payload.key,
      payload.uploadId,
    ).abort();
  } catch (error) {
    console.error('abortMultipartUpload failed', error);
  }
  return c.json({ ok: true });
});

export default routes;