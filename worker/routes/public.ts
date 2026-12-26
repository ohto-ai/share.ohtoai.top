import { Hono, type Context } from 'hono';
import type {
  BrowseChild,
  BrowseResponse,
  FileDetail,
  FileLockedResponse,
  FilePageResponse,
  FolderInfo,
  LockedResponse,
  UnlockResponse,
} from '../../shared/types';
import type { AppContext } from '../env';
import { getOptionalAdmin } from '../lib/auth';
import { isInlineSafe } from '../lib/content-types';
import { verifyPassword } from '../lib/crypto';
import {
  getChildNodes,
  getNode,
  getNodeChain,
  getSiteSettings,
  type NodeRow,
} from '../lib/db';
import {
  evaluateChain,
  GRANT_TTL_MS,
  hasGrant,
  readGrants,
  toBreadcrumbs,
  writeGrants,
  type Grants,
} from '../lib/grants';
import {
  ApiError,
  getClientIp,
  isUuid,
  parseNodeId,
  readJson,
  validatePassword,
} from '../lib/http';
import {
  clearRateLimit,
  consumeRateLimit,
  hashClientIp,
} from '../lib/security';
import { getSessionSecret } from '../lib/auth';
import { contentDisposition as dispositionHeader } from '../lib/http';

const routes = new Hono<AppContext>();

function folderInfo(node: NodeRow): FolderInfo {
  return {
    id: node.id,
    name: node.name,
    description: node.description,
    visibility: node.visibility,
  };
}

function lockedAt(chain: NodeRow[], grants: Grants, isAdmin: boolean): {
  evaluation: ReturnType<typeof evaluateChain>;
  index: number;
} {
  const evaluation = evaluateChain(chain, isAdmin, grants);
  if (evaluation.status !== 'locked') {
    return { evaluation, index: -1 };
  }
  return {
    evaluation,
    index: chain.findIndex((node) => node.id === evaluation.node.id),
  };
}

routes.get('/site', async (c) => {
  const settings = await getSiteSettings(c.env.DB);
  return c.json(settings);
});

routes.get('/folders/:id', async (c) => {
  const id = c.req.param('id');
  const settings = await getSiteSettings(c.env.DB);

  let chain: NodeRow[] = [];
  let currentInfo: FolderInfo;

  if (id === 'root') {
    currentInfo = {
      id: 'root',
      name: settings.siteName,
      description: settings.siteDescription,
      visibility: 'public',
    };
  } else {
    if (!isUuid(id)) {
      throw new ApiError(404, '文件夹不存在', 'NOT_FOUND');
    }
    const node = await getNode(c.env.DB, id);
    if (!node || node.kind !== 'folder') {
      throw new ApiError(404, '文件夹不存在', 'NOT_FOUND');
    }
    chain = await getNodeChain(c.env.DB, id);
    currentInfo = folderInfo(node);
  }

  const admin = await getOptionalAdmin(c);
  const isAdmin = Boolean(admin);
  const grants = await readGrants(c, c.env);
  const { evaluation, index } = lockedAt(chain, grants, isAdmin);

  if (evaluation.status === 'private') {
    throw new ApiError(404, '文件夹不存在', 'NOT_FOUND');
  }

  if (evaluation.status === 'locked') {
    const lockedNode = evaluation.node;
    const payload: LockedResponse = {
      locked: true,
      reason: 'password',
      folder: currentInfo,
      lockedFolder: {
        id: lockedNode.id,
        name: lockedNode.name,
        description: lockedNode.description,
      },
      breadcrumbs: toBreadcrumbs(chain.slice(0, Math.max(0, index))),
      viewerAdmin: false,
    };
    return c.json(payload);
  }

  const rows = await getChildNodes(
    c.env.DB,
    id === 'root' ? null : id,
  );

  const children: BrowseChild[] = [];
  for (const row of rows) {
    if (row.kind === 'folder') {
      if (row.visibility === 'private' && !isAdmin) continue;
      children.push({
        kind: 'folder',
        id: row.id,
        name: row.name,
        description: row.description,
        visibility: row.visibility,
        locked:
          row.visibility === 'password' &&
          !isAdmin &&
          !hasGrant(grants, row.id),
        childCount: Number(
          row.visible_child_count ?? row.child_count ?? 0,
        ),
        updatedAt: row.updated_at,
      });
    } else {
      children.push({
        kind: 'file',
        id: row.id,
        name: row.name,
        description: row.description,
        size: Number(row.size ?? 0),
        contentType: row.content_type ?? 'application/octet-stream',
        updatedAt: row.updated_at,
        downloadCount: Number(row.download_count ?? 0),
      });
    }
  }

  const payload: BrowseResponse = {
    locked: false,
    folder: currentInfo,
    breadcrumbs:
      id === 'root' ? [] : toBreadcrumbs(chain.slice(0, -1)),
    children,
    viewerAdmin: isAdmin,
  };
  return c.json(payload);
});

routes.post('/folders/:id/unlock', async (c) => {
  const id = parseNodeId(c.req.param('id'));
  const node = await getNode(c.env.DB, id);
  if (!node || node.kind !== 'folder' || node.visibility !== 'password') {
    throw new ApiError(404, '文件夹不存在或无需密码', 'NOT_FOUND');
  }
  if (!node.password_hash) {
    throw new ApiError(403, '文件夹密码配置异常，请联系管理员', 'PASSWORD_NOT_SET');
  }

  const secret = getSessionSecret(c.env);
  const body = await readJson(c, 4 * 1024);
  const password = validatePassword(body.password);

  const ip = getClientIp(c);
  const ipHash = await hashClientIp(ip, c.env.SESSION_SECRET);
  const ipKey = `unlock:ip:${ipHash}`;
  const folderKey = `unlock:folder:${ipHash}:${id}`;

  const [globalLimit, folderLimit] = await Promise.all([
    consumeRateLimit(c.env.DB, ipKey, 20, 10 * 60 * 1000),
    consumeRateLimit(c.env.DB, folderKey, 5, 10 * 60 * 1000),
  ]);

  if (globalLimit.limited || folderLimit.limited) {
    throw new ApiError(
      429,
      '尝试次数过多，请稍后再试',
      'RATE_LIMITED',
      {
        retryAfter: Math.max(
          globalLimit.retryAfter,
          folderLimit.retryAfter,
        ),
      },
    );
  }

  const valid = await verifyPassword(password, node.password_hash);
  if (!valid) {
    throw new ApiError(401, '密码错误', 'BAD_PASSWORD');
  }

  await Promise.all([
    clearRateLimit(c.env.DB, ipKey),
    clearRateLimit(c.env.DB, folderKey),
  ]);

  const grants = await readGrants(c, c.env);
  const expiresAt = Date.now() + GRANT_TTL_MS;
  grants[id] = expiresAt;
  await writeGrants(c, grants, secret);

  const payload: UnlockResponse = { ok: true, expiresAt };
  return c.json(payload);
});

interface FileAccessResult {
  file: NodeRow;
  parentChain: NodeRow[];
  evaluation: ReturnType<typeof evaluateChain>;
  isAdmin: boolean;
}

async function resolveFileAccess(
  c: Context<AppContext>,
  id: string,
): Promise<FileAccessResult> {
  if (!isUuid(id)) {
    throw new ApiError(404, '文件不存在', 'NOT_FOUND');
  }
  const file = await getNode(c.env.DB, id);
  if (!file || file.kind !== 'file') {
    throw new ApiError(404, '文件不存在', 'NOT_FOUND');
  }

  const parentChain = file.parent_id
    ? await getNodeChain(c.env.DB, file.parent_id)
    : [];
  const admin = await getOptionalAdmin(c);
  const isAdmin = Boolean(admin);
  const grants = await readGrants(c, c.env);
  const evaluation = evaluateChain(parentChain, isAdmin, grants);

  return { file, parentChain, evaluation, isAdmin };
}

routes.get('/files/:id', async (c) => {
  const id = c.req.param('id');
  const { file, parentChain, evaluation, isAdmin } = await resolveFileAccess(
    c,
    id,
  );

  if (evaluation.status === 'private') {
    throw new ApiError(404, '文件不存在', 'NOT_FOUND');
  }

  if (evaluation.status === 'locked') {
    const lockedNode = evaluation.node;
    const index = parentChain.findIndex(
      (node) => node.id === lockedNode.id,
    );
    const payload: FileLockedResponse = {
      locked: true,
      reason: 'password',
      lockedFolder: {
        id: lockedNode.id,
        name: lockedNode.name,
        description: lockedNode.description,
      },
      breadcrumbs: toBreadcrumbs(parentChain.slice(0, Math.max(0, index))),
      file: { id: file.id, name: file.name },
      viewerAdmin: false,
    };
    return c.json(payload);
  }

  const payload: FileDetail = {
    locked: false,
    id: file.id,
    name: file.name,
    description: file.description,
    size: Number(file.size ?? 0),
    contentType: file.content_type ?? 'application/octet-stream',
    updatedAt: file.updated_at,
    downloadCount: Number(file.download_count ?? 0),
    parentId: file.parent_id,
    breadcrumbs: toBreadcrumbs(parentChain),
    viewerAdmin: isAdmin,
    contentUrl: `/api/files/${file.id}/content`,
    downloadUrl: `/api/files/${file.id}/content?download=1`,
  };
  const response: FilePageResponse = payload;
  return c.json(response);
});

function buildContentHeaders(
  file: NodeRow,
  download: boolean,
): Headers {
  const contentType = file.content_type ?? 'application/octet-stream';
  const disposition =
    download || !isInlineSafe(contentType) ? 'attachment' : 'inline';
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set(
    'Content-Disposition',
    dispositionHeader(disposition, file.name),
  );
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Pragma', 'no-cache');
  headers.set('Vary', 'Cookie');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (file.etag) {
    headers.set('ETag', `"${file.etag.replace(/^"|"$/g, '')}"`);
  }
  return headers;
}

routes.on(['GET', 'HEAD'], '/files/:id/content', async (c) => {
  const id = c.req.param('id');
  const { file, evaluation, isAdmin } = await resolveFileAccess(c, id);

  if (evaluation.status === 'private') {
    throw new ApiError(404, '文件不存在', 'NOT_FOUND');
  }
  if (evaluation.status === 'locked') {
    throw new ApiError(
      403,
      '文件所在文件夹受密码保护',
      'LOCKED',
      {
        lockedFolder: {
          id: evaluation.node.id,
          name: evaluation.node.name,
          description: evaluation.node.description,
        },
      },
    );
  }

  if (!file.object_key) {
    throw new ApiError(404, '文件内容不存在', 'NOT_FOUND');
  }

  const download = c.req.query('download') === '1';
  const headers = buildContentHeaders(file, download);

  if (c.req.method === 'HEAD') {
    const object = await c.env.BUCKET.head(file.object_key);
    if (!object) {
      throw new ApiError(404, '文件内容不存在', 'NOT_FOUND');
    }
    headers.set('Content-Length', String(object.size));
    headers.set('ETag', object.httpEtag);
    return new Response(null, { status: 200, headers });
  }

  const rangeHeader = c.req.header('range');
  const object = await c.env.BUCKET.get(
    file.object_key,
    rangeHeader ? { range: c.req.raw.headers } : undefined,
  );
  if (!object) {
    throw new ApiError(404, '文件内容不存在', 'NOT_FOUND');
  }

  // 只统计主动点击的完整下载：不统计预览、HEAD、Range 分段和管理员下载。
  // admin=1 由后台下载按钮附加；isAdmin 用于覆盖管理员从公开页下载的情况。
  if (
    download &&
    !rangeHeader &&
    !isAdmin &&
    c.req.query('admin') !== '1'
  ) {
    const increment = c.env.DB.prepare(
      'UPDATE share_nodes SET download_count = download_count + 1 WHERE id = ?',
    )
      .bind(file.id)
      .run()
      .catch((error) => {
        console.error('Failed to increment download count', error);
      });
    c.executionCtx.waitUntil(increment);
  }

  const range = rangeHeader ? object.range : undefined;
  let status = 200;
  let length = object.size;

  if (range) {
    let offset: number;
    let rangeLength: number;
    if ('suffix' in range) {
      rangeLength = Math.min(range.suffix, object.size);
      offset = Math.max(0, object.size - rangeLength);
    } else {
      offset = range.offset ?? 0;
      rangeLength = range.length ?? Math.max(0, object.size - offset);
    }
    length = rangeLength;
    status = 206;
    headers.set(
      'Content-Range',
      `bytes ${offset}-${offset + Math.max(0, rangeLength - 1)}/${object.size}`,
    );
  }

  headers.set('Content-Length', String(length));
  headers.set('ETag', object.httpEtag);

  return new Response(object.body, { status, headers });
});

export default routes;