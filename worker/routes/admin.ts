import { Hono, type Context } from 'hono';
import type {
  AdminBrowseResponse,
  AdminChild,
  AdminFileCard,
  AdminFolder,
  AdminSession,
  AdminTreeResponse,
  DeleteNodeResponse,
  MoveNodeResponse,
  SiteSettings,
  UploadInitResponse,
  UploadedFileResponse,
} from '../../shared/types';
import type { AppContext } from '../env';
import {
  adminSession,
  clearAdminSession,
  getSessionSecret,
  issueAdminSession,
  issueSsoAdminSession,
  passwordLoginEnabled,
  requireAdmin,
  verifyAdminPassword,
} from '../lib/auth';
import { detectContentType } from '../lib/content-types';
import { hashPassword, randomId } from '../lib/crypto';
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
  ApiError,
  getClientIp,
  parseNodeId,
  parseVisibility,
  readJson,
  sanitizeDescription,
  sanitizeName,
  validatePassword,
} from '../lib/http';
import {
  clearRateLimit,
  consumeRateLimit,
  hashClientIp,
} from '../lib/security';
import { toBreadcrumbs } from '../lib/grants';
import {
  beginSsoLogin,
  finishSsoLogin,
  ssoConfigured,
} from '../lib/sso';
import {
  buildMultipartPlan,
  MAX_FILE_SIZE,
  SINGLE_UPLOAD_LIMIT,
  signUploadToken,
  verifyUploadToken,
  type UploadTokenPayload,
} from '../lib/uploads';

const routes = new Hono<AppContext>();

const LOGIN_RATE_LIMIT = 10;
const LOGIN_RATE_WINDOW_MS = 10 * 60 * 1000;

// 登录与退出不需要管理员身份，必须注册在 requireAdmin 之前。
routes.post('/login', async (c) => {
  if (!passwordLoginEnabled(c.env)) {
    throw new ApiError(403, '管理密码登录未启用', 'PASSWORD_LOGIN_DISABLED');
  }

  const secret = getSessionSecret(c.env);
  const body = await readJson(c, 4 * 1024);
  if (typeof body.password !== 'string' || !body.password.trim()) {
    throw new ApiError(400, '请输入管理密码', 'BAD_PASSWORD');
  }
  if (Array.from(body.password).length > 256) {
    throw new ApiError(400, '密码过长', 'BAD_PASSWORD');
  }

  const ipHash = await hashClientIp(getClientIp(c), secret);
  const rateKey = `admin-login:ip:${ipHash}`;
  const limit = await consumeRateLimit(
    c.env.DB,
    rateKey,
    LOGIN_RATE_LIMIT,
    LOGIN_RATE_WINDOW_MS,
  );
  if (limit.limited) {
    throw new ApiError(429, '尝试次数过多，请稍后再试', 'RATE_LIMITED', {
      retryAfter: limit.retryAfter,
    });
  }

  const valid = await verifyAdminPassword(c.env, body.password);
  if (!valid) {
    throw new ApiError(401, '管理密码错误', 'BAD_PASSWORD');
  }

  await clearRateLimit(c.env.DB, rateKey);
  const admin = await issueAdminSession(c);
  const payload: AdminSession = adminSession(admin);
  return c.json(payload);
});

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

  await issueSsoAdminSession(c, result.user);
  const response = c.redirect(result.returnTo || '/admin', 303);
  for (const cookie of result.setCookies) {
    response.headers.append('Set-Cookie', cookie);
  }
  return response;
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

routes.get('/session', (c) => {
  const payload: AdminSession = adminSession(c.get('admin'));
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
    `UPDATE nodes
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
    'UPDATE nodes SET name = ?, description = ?, updated_at = ? WHERE id = ?',
  )
    .bind(name, description, Date.now(), id)
    .run();

  const updated = await getNode(c.env.DB, id);
  if (!updated) {
    throw new ApiError(500, '读取文件记录失败', 'DB_ERROR');
  }
  return c.json({ file: toAdminFileCard(updated) });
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
      'UPDATE nodes SET parent_id = ?, name = ?, updated_at = ? WHERE id = ?',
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
    await c.env.DB.prepare('DELETE FROM nodes WHERE id = ?').bind(id).run();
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
        `INSERT INTO settings (key, value) VALUES (?, ?)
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
  return (
    payload.key === `files/${payload.fileId}` &&
    payload.name.length > 0 &&
    payload.name.length <= 120 &&
    payload.size >= 0
  );
}

async function assertParentAvailable(
  c: Context<AppContext>,
  parentId: string | null,
): Promise<void> {
  if (!parentId) return;
  const parent = await c.env.DB.prepare(
    'SELECT id, kind FROM nodes WHERE id = ?',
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