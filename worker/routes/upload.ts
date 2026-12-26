import { Hono, type Context } from 'hono';
import type {
  CreateUploadKeyFolderResponse,
  PublicUploadedFile,
  PublicUploadedFileResponse,
  PublicUploadKeyInfo,
  UploadInitResponse,
} from '../../shared/types';
import type { AppContext } from '../env';
import { getSessionSecret } from '../lib/auth';
import { detectContentType } from '../lib/content-types';
import { randomId } from '../lib/crypto';
import {
  getNode,
  getNodeChain,
  insertNode,
  nameExists,
  nextAvailableName,
  touchParent,
  type NodeRow,
} from '../lib/db';
import {
  hasAnyHash,
  hashBuffer,
  hashRequirementsFrom,
  hashStream,
  verifyHashes,
  type HashAlgorithm,
} from '../lib/hashes';
import {
  ApiError,
  isUuid,
  readJson,
  sanitizeName,
} from '../lib/http';
import {
  getUploadKeyById,
  getUploadKeyBySecret,
  isExtensionAllowed,
  isFolderAllowedForKey,
  isUploadKeyExpired,
  isValidUploadKeyFormat,
  parseAllowedExtensions,
  resolveFolderTarget,
  toUploadKeyFolder,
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

function keyInvalidError(): ApiError {
  return new ApiError(404, '上传密钥无效', 'UPLOAD_KEY_INVALID');
}

function keyExpiredError(): ApiError {
  return new ApiError(410, '上传密钥已过期', 'UPLOAD_KEY_EXPIRED');
}

function tokenInvalidError(): ApiError {
  return new ApiError(401, '上传凭证无效或已过期', 'UPLOAD_TOKEN_INVALID');
}

function toPublicUploadedFile(node: NodeRow): PublicUploadedFile {
  return {
    id: node.id,
    name: node.name,
    size: Number(node.size ?? 0),
  };
}

async function requireSecretKey(
  c: Context<AppContext>,
  secret: string,
): Promise<UploadKeyRow> {
  if (!isValidUploadKeyFormat(secret)) {
    throw keyInvalidError();
  }
  const key = await getUploadKeyBySecret(c.env.DB, secret);
  if (!key) {
    throw keyInvalidError();
  }
  if (isUploadKeyExpired(key)) {
    throw keyExpiredError();
  }
  return key;
}

async function verifyKeyToken(
  c: Context<AppContext>,
  token: string,
): Promise<{ payload: UploadTokenPayload; key: UploadKeyRow }> {
  const secret = getSessionSecret(c.env);
  const payload = await verifyUploadToken(token, secret);
  if (
    !payload ||
    payload.scope !== 'upload-key' ||
    typeof payload.keyId !== 'string' ||
    !hasValidUploadKeyFields(payload)
  ) {
    throw tokenInvalidError();
  }
  const key = await getUploadKeyById(c.env.DB, payload.keyId);
  if (!key) {
    throw tokenInvalidError();
  }
  if (isUploadKeyExpired(key)) {
    throw keyExpiredError();
  }
  return { payload, key };
}

async function assertParentAllowedForToken(
  c: Context<AppContext>,
  key: UploadKeyRow,
  parentId: string | null,
): Promise<void> {
  if (key.mode === 'single' && parentId !== key.parent_id) {
    throw new ApiError(403, '目标文件夹不在授权范围内', 'FOLDER_NOT_ALLOWED');
  }

  if (parentId === null) {
    if (key.parent_id !== null) {
      throw new ApiError(
        403,
        '目标文件夹不在授权范围内',
        'FOLDER_NOT_ALLOWED',
      );
    }
    return;
  }

  const folder = await getNode(c.env.DB, parentId);
  if (!folder || folder.kind !== 'folder') {
    throw new ApiError(400, '目标文件夹已不存在', 'PARENT_NOT_FOUND');
  }
  if (parentId === key.parent_id) return;
  if (!isFolderAllowedForKey(key, parentId, folder)) {
    throw new ApiError(403, '目标文件夹不在授权范围内', 'FOLDER_NOT_ALLOWED');
  }
  if (key.parent_id) {
    const chain = await getNodeChain(c.env.DB, parentId);
    if (!chain.some((node) => node.id === key.parent_id)) {
      throw new ApiError(
        403,
        '目标文件夹不在授权范围内',
        'FOLDER_NOT_ALLOWED',
      );
    }
  }
}

async function resolveUploadParent(
  c: Context<AppContext>,
  key: UploadKeyRow,
  rawParent: unknown,
): Promise<string | null> {
  if (key.mode === 'single') {
    await assertParentAllowedForToken(c, key, key.parent_id);
    return key.parent_id;
  }

  let parentId: string | null = key.parent_id;
  if (rawParent !== undefined && rawParent !== null && rawParent !== '') {
    if (rawParent === 'root') {
      parentId = null;
    } else if (typeof rawParent === 'string' && isUuid(rawParent)) {
      parentId = rawParent;
    } else {
      throw new ApiError(
        403,
        '目标文件夹不在授权范围内',
        'FOLDER_NOT_ALLOWED',
      );
    }
  }
  await assertParentAllowedForToken(c, key, parentId);
  return parentId;
}

function assertKeyQuota(key: UploadKeyRow, name: string, size: number): void {
  if (key.mode === 'single') {
    if (key.used_files > 0) {
      throw new ApiError(409, '该密钥已完成上传', 'KEY_USED');
    }
    if (key.size !== null && size !== key.size) {
      throw new ApiError(
        400,
        `文件大小必须为 ${key.size} 字节`,
        'SIZE_MISMATCH',
      );
    }
    return;
  }

  const allowed = parseAllowedExtensions(key.allowed_extensions);
  if (!isExtensionAllowed(name, allowed)) {
    throw new ApiError(
      403,
      allowed
        ? `不允许上传该类型文件，允许的后缀：${allowed.join('、')}`
        : '不允许上传该类型文件',
      'EXTENSION_NOT_ALLOWED',
    );
  }
  if (key.max_files !== null && key.used_files >= key.max_files) {
    throw new ApiError(
      409,
      `上传数量已达上限（最多 ${key.max_files} 个文件）`,
      'KEY_EXHAUSTED',
    );
  }
  if (
    key.max_total_size !== null &&
    key.used_bytes + size > key.max_total_size
  ) {
    const remaining = Math.max(0, key.max_total_size - key.used_bytes);
    throw new ApiError(
      413,
      `超出总大小限制，剩余 ${remaining} 字节`,
      'KEY_QUOTA_EXCEEDED',
    );
  }
}

function quotaError(
  key: UploadKeyRow | null,
  size: number,
): ApiError {
  if (!key || isUploadKeyExpired(key)) {
    return keyExpiredError();
  }
  if (key.mode === 'single' && key.used_files > 0) {
    return new ApiError(409, '该密钥已完成上传', 'KEY_USED');
  }
  if (key.mode === 'multi') {
    if (key.max_files !== null && key.used_files >= key.max_files) {
      return new ApiError(
        409,
        `上传数量已达上限（最多 ${key.max_files} 个文件）`,
        'KEY_EXHAUSTED',
      );
    }
    if (
      key.max_total_size !== null &&
      key.used_bytes + size > key.max_total_size
    ) {
      const remaining = Math.max(0, key.max_total_size - key.used_bytes);
      return new ApiError(
        413,
        `超出总大小限制，剩余 ${remaining} 字节`,
        'KEY_QUOTA_EXCEEDED',
      );
    }
  }
  return new ApiError(409, '上传密钥当前不可用', 'KEY_UNAVAILABLE');
}

function hashLabels(algos: HashAlgorithm[]): string {
  return algos.map((algo) => algo.toUpperCase()).join(' / ');
}

async function findExistingForToken(
  c: Context<AppContext>,
  payload: UploadTokenPayload,
): Promise<NodeRow | null> {
  const existing = await getNode(c.env.DB, payload.fileId);
  if (!existing) return null;
  if (
    existing.kind !== 'file' ||
    existing.object_key !== payload.key ||
    existing.upload_key_id !== payload.keyId
  ) {
    throw new ApiError(409, '上传记录冲突', 'UPLOAD_CONFLICT');
  }
  return existing;
}

function isUniqueError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /UNIQUE constraint failed/i.test(error.message)
  );
}

async function rollbackKeyUsage(
  db: D1Database,
  key: UploadKeyRow,
  fileId: string,
  size: number,
): Promise<void> {
  if (key.mode === 'single') {
    await db
      .prepare(
        `UPDATE share_upload_keys
         SET used_files = 0, used_bytes = 0,
             completed_file_id = NULL, completed_at = NULL
         WHERE id = ? AND completed_file_id = ?`,
      )
      .bind(key.id, fileId)
      .run();
    return;
  }
  await db
    .prepare(
      `UPDATE share_upload_keys
       SET used_files = MAX(0, used_files - 1),
           used_bytes = MAX(0, used_bytes - ?)
       WHERE id = ?`,
    )
    .bind(size, key.id)
    .run();
}

async function finalizeKeyUpload(
  c: Context<AppContext>,
  key: UploadKeyRow,
  payload: UploadTokenPayload,
  object: R2Object,
): Promise<PublicUploadedFile> {
  const existing = await findExistingForToken(c, payload);
  if (existing) return toPublicUploadedFile(existing);

  await assertParentAllowedForToken(c, key, payload.parentId);

  const now = Date.now();
  let claimed = false;
  if (key.mode === 'single') {
    const result = await c.env.DB.prepare(
      `UPDATE share_upload_keys
       SET used_files = 1, used_bytes = ?, completed_file_id = ?,
           completed_at = ?
       WHERE id = ? AND used_files = 0 AND expires_at > ?`,
    )
      .bind(payload.size, payload.fileId, now, key.id, now)
      .run();
    claimed = Boolean(result.meta.changes);
  } else {
    const result = await c.env.DB.prepare(
      `UPDATE share_upload_keys
       SET used_files = used_files + 1, used_bytes = used_bytes + ?
       WHERE id = ? AND expires_at > ?
         AND (max_files IS NULL OR used_files + 1 <= max_files)
         AND (max_total_size IS NULL OR used_bytes + ? <= max_total_size)`,
    )
      .bind(payload.size, key.id, now, payload.size)
      .run();
    claimed = Boolean(result.meta.changes);
  }

  if (!claimed) {
    const latest = await getUploadKeyById(c.env.DB, key.id);
    throw quotaError(latest, payload.size);
  }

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
        uploadKeyId: key.id,
      });
      await touchParent(c.env.DB, payload.parentId).catch(() => undefined);
      return toPublicUploadedFile(node);
    } catch (error) {
      lastError = error;
      if (!isUniqueError(error)) break;
    }
  }

  await rollbackKeyUsage(c.env.DB, key, payload.fileId, payload.size).catch(
    () => undefined,
  );
  await c.env.BUCKET.delete(payload.key).catch(() => undefined);
  console.error('Failed to finalize upload key upload', lastError);
  throw new ApiError(500, '保存文件记录失败，请重试', 'DB_ERROR');
}

routes.get('/:key', async (c) => {
  const key = await requireSecretKey(c, c.req.param('key'));
  const target = await resolveFolderTarget(c.env.DB, key.parent_id);
  const payload: PublicUploadKeyInfo = {
    name: key.name,
    mode: key.mode,
    targetFolder: target,
    createdAt: key.created_at,
    expiresAt: key.expires_at,
    fileName: key.file_name,
    size: key.size,
    md5: key.md5,
    sha1: key.sha1,
    sha256: key.sha256,
    completed: key.mode === 'single' && key.used_files > 0,
    maxFiles: key.max_files,
    maxTotalSize: key.max_total_size,
    allowedExtensions: parseAllowedExtensions(key.allowed_extensions),
    allowSubfolders: Boolean(key.allow_subfolders),
    usedFiles: key.used_files,
    usedBytes: key.used_bytes,
  };
  return c.json(payload);
});

routes.post('/:key/folders', async (c) => {
  const key = await requireSecretKey(c, c.req.param('key'));
  if (key.mode !== 'multi' || !key.allow_subfolders) {
    throw new ApiError(
      403,
      '该上传密钥不允许创建子文件夹',
      'SUBFOLDERS_NOT_ALLOWED',
    );
  }

  const body = await readJson(c, 4 * 1024);
  const name = sanitizeName(body.name);
  const parentId = await resolveUploadParent(c, key, body.parentId);

  const count = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM share_nodes WHERE upload_key_id = ? AND kind = 'folder'",
  )
    .bind(key.id)
    .first<{ count: number }>();
  if (Number(count?.count ?? 0) >= 200) {
    throw new ApiError(
      400,
      '该上传密钥创建的子文件夹数量已达上限',
      'FOLDER_LIMIT',
    );
  }

  if (await nameExists(c.env.DB, parentId, name)) {
    throw new ApiError(409, '同级下已存在同名项目', 'NAME_EXISTS');
  }

  const node = await insertNode(c.env.DB, {
    id: randomId(),
    parentId,
    kind: 'folder',
    name,
    visibility: 'inherit',
    uploadKeyId: key.id,
  });
  await touchParent(c.env.DB, parentId);

  const payload: CreateUploadKeyFolderResponse = {
    folder: toUploadKeyFolder(node),
  };
  return c.json(payload);
});

routes.post('/:key/files', async (c) => {
  const key = await requireSecretKey(c, c.req.param('key'));
  const body = await readJson(c, 16 * 1024);

  if (key.mode === 'single' && key.used_files > 0) {
    throw new ApiError(409, '该密钥已完成上传', 'KEY_USED');
  }

  const parentId = await resolveUploadParent(c, key, body.parentId);
  const size = Number(body.size);
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new ApiError(400, '文件大小不合法', 'BAD_SIZE');
  }
  if (size > MAX_FILE_SIZE) {
    throw new ApiError(413, '文件超过 100 GiB 上限', 'FILE_TOO_LARGE');
  }

  const name =
    key.mode === 'single' && key.file_name
      ? key.file_name
      : sanitizeName(body.name);

  assertKeyQuota(key, name, size);

  const contentType = detectContentType(
    name,
    typeof body.contentType === 'string' ? body.contentType : null,
  );
  const fileId = randomId();
  const objectKey = `files/${fileId}`;
  const secret = getSessionSecret(c.env);
  const now = Date.now();
  const basePayload = {
    scope: 'upload-key' as const,
    keyId: key.id,
    fileId,
    key: objectKey,
    parentId,
    name,
    size,
    contentType,
  };

  if (size <= SINGLE_UPLOAD_LIMIT) {
    const token = await signUploadToken(
      {
        ...basePayload,
        exp: Math.min(now + 2 * 60 * 60 * 1000, key.expires_at),
        mode: 'single',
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

  const multipart = await c.env.BUCKET.createMultipartUpload(objectKey, {
    httpMetadata: { contentType },
  });
  const token = await signUploadToken(
    {
      ...basePayload,
      exp: Math.min(now + 24 * 60 * 60 * 1000, key.expires_at),
      mode: 'multipart',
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

routes.put('/files/single', async (c) => {
  const token = c.req.header('x-upload-token');
  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const { payload, key } = await verifyKeyToken(c, token);
  if (payload.mode !== 'single') {
    throw tokenInvalidError();
  }

  const existing = await findExistingForToken(c, payload);
  if (existing) {
    const response: PublicUploadedFileResponse = {
      file: toPublicUploadedFile(existing),
    };
    return c.json(response);
  }

  assertKeyQuota(key, payload.name, payload.size);
  await assertParentAllowedForToken(c, key, payload.parentId);

  if (payload.size > SINGLE_UPLOAD_LIMIT) {
    throw new ApiError(413, '小文件直传请求过大', 'FILE_TOO_LARGE');
  }
  const contentLength = c.req.header('content-length');
  if (
    contentLength !== undefined &&
    Number(contentLength) > SINGLE_UPLOAD_LIMIT
  ) {
    throw new ApiError(413, '小文件直传请求过大', 'FILE_TOO_LARGE');
  }

  const buffer = new Uint8Array(await c.req.arrayBuffer());
  if (buffer.byteLength !== payload.size) {
    throw new ApiError(400, '上传内容大小与声明不一致', 'SIZE_MISMATCH');
  }

  if (key.mode === 'single') {
    const expected = {
      md5: key.md5,
      sha1: key.sha1,
      sha256: key.sha256,
    };
    const need = hashRequirementsFrom(expected);
    if (hasAnyHash(need)) {
      const computed = await hashBuffer(buffer, need);
      const mismatches = await verifyHashes(expected, computed);
      if (mismatches.length > 0) {
        throw new ApiError(
          400,
          `文件 ${hashLabels(mismatches)} 校验失败`,
          'HASH_MISMATCH',
          { mismatches },
        );
      }
    }
  }

  const object = await c.env.BUCKET.put(payload.key, buffer, {
    httpMetadata: { contentType: payload.contentType },
  });
  if (!object) {
    throw new ApiError(500, '写入 R2 失败', 'STORAGE_ERROR');
  }
  if (object.size !== payload.size) {
    await c.env.BUCKET.delete(payload.key).catch(() => undefined);
    throw new ApiError(400, '上传内容大小与声明不一致', 'SIZE_MISMATCH');
  }

  try {
    const file = await finalizeKeyUpload(c, key, payload, object);
    const response: PublicUploadedFileResponse = { file };
    return c.json(response);
  } catch (error) {
    await c.env.BUCKET.delete(payload.key).catch(() => undefined);
    throw error;
  }
});

routes.put('/files/part', async (c) => {
  const token = c.req.header('x-upload-token');
  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const { payload, key } = await verifyKeyToken(c, token);
  if (
    payload.mode !== 'multipart' ||
    !payload.uploadId ||
    !payload.partSize ||
    !payload.partCount
  ) {
    throw tokenInvalidError();
  }
  if (key.mode === 'single' && key.used_files > 0) {
    throw new ApiError(409, '该密钥已完成上传', 'KEY_USED');
  }

  const partNumber = Number(c.req.header('x-part-number'));
  if (
    !Number.isInteger(partNumber) ||
    partNumber < 1 ||
    partNumber > payload.partCount
  ) {
    throw new ApiError(400, '分片编号不合法', 'BAD_PART_NUMBER');
  }

  const contentLength = c.req.header('content-length');
  if (
    contentLength !== undefined &&
    Number(contentLength) > payload.partSize
  ) {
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

routes.post('/files/complete', async (c) => {
  const token = c.req.header('x-upload-token');
  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const { payload, key } = await verifyKeyToken(c, token);
  if (
    payload.mode !== 'multipart' ||
    !payload.uploadId ||
    !payload.partCount
  ) {
    throw tokenInvalidError();
  }

  const existing = await findExistingForToken(c, payload);
  if (existing) {
    const response: PublicUploadedFileResponse = {
      file: toPublicUploadedFile(existing),
    };
    return c.json(response);
  }

  assertKeyQuota(key, payload.name, payload.size);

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

  await assertParentAllowedForToken(c, key, payload.parentId);

  const multipart = c.env.BUCKET.resumeMultipartUpload(
    payload.key,
    payload.uploadId,
  );

  let object: R2Object;
  try {
    object = await multipart.complete(parts);
  } catch (error) {
    const raced = await getNode(c.env.DB, payload.fileId);
    if (
      raced &&
      raced.kind === 'file' &&
      raced.object_key === payload.key
    ) {
      const response: PublicUploadedFileResponse = {
        file: toPublicUploadedFile(raced),
      };
      return c.json(response);
    }
    console.error('completeMultipartUpload failed', error);
    throw new ApiError(400, '合并分片失败，请重新上传', 'COMPLETE_FAILED');
  }

  if (object.size !== payload.size) {
    await c.env.BUCKET.delete(payload.key).catch(() => undefined);
    throw new ApiError(400, '上传内容大小与声明不一致', 'SIZE_MISMATCH');
  }

  if (key.mode === 'single') {
    const expected = {
      md5: key.md5,
      sha1: key.sha1,
      sha256: key.sha256,
    };
    const need = hashRequirementsFrom(expected);
    if (hasAnyHash(need)) {
      const stored = await c.env.BUCKET.get(payload.key);
      if (!stored || !stored.body) {
        throw new ApiError(500, '读取已上传内容失败', 'STORAGE_ERROR');
      }
      let computed;
      try {
        computed = await hashStream(stored.body, need);
      } catch (error) {
        console.error('hashStream failed', error);
        await c.env.BUCKET.delete(payload.key).catch(() => undefined);
        throw new ApiError(500, '校验文件哈希失败', 'HASH_CHECK_FAILED');
      }
      const mismatches = await verifyHashes(expected, computed);
      if (mismatches.length > 0) {
        await c.env.BUCKET.delete(payload.key).catch(() => undefined);
        throw new ApiError(
          400,
          `文件 ${hashLabels(mismatches)} 校验失败`,
          'HASH_MISMATCH',
          { mismatches },
        );
      }
    }
  }

  try {
    const file = await finalizeKeyUpload(c, key, payload, object);
    const response: PublicUploadedFileResponse = { file };
    return c.json(response);
  } catch (error) {
    await c.env.BUCKET.delete(payload.key).catch(() => undefined);
    throw error;
  }
});

routes.post('/files/abort', async (c) => {
  const token = c.req.header('x-upload-token');
  if (!token) {
    throw new ApiError(400, '缺少上传凭证', 'MISSING_UPLOAD_TOKEN');
  }

  const { payload } = await verifyKeyToken(c, token);
  if (payload.mode !== 'multipart' || !payload.uploadId) {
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
