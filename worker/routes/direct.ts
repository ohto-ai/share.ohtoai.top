import { Hono } from 'hono';
import type { AppContext } from '../env';
import { isInlineSafe } from '../lib/content-types';
import { getNode, type NodeRow } from '../lib/db';
import { contentDisposition as dispositionHeader } from '../lib/http';

const routes = new Hono<AppContext>();

interface DirectLinkRow {
  id: string;
  token: string;
  node_id: string;
  created_at: number;
  expires_at: number | null;
  download_count: number;
}

function plainError(message: string, status: number): Response {
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  return new Response(message, { status, headers });
}

function buildHeaders(file: NodeRow, download: boolean): Headers {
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
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  if (file.etag) {
    headers.set('ETag', `"${file.etag.replace(/^"|"$/g, '')}"`);
  }
  return headers;
}

routes.on(['GET', 'HEAD'], '/d/:token', async (c) => {
  const token = c.req.param('token');
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    return plainError('直链不存在或已过期', 404);
  }

  const link = await c.env.DB.prepare(
    'SELECT * FROM share_direct_links WHERE token = ?',
  )
    .bind(token)
    .first<DirectLinkRow>();
  if (!link) {
    return plainError('直链不存在或已过期', 404);
  }
  if (link.expires_at !== null && link.expires_at <= Date.now()) {
    return plainError('直链不存在或已过期', 404);
  }

  const file = await getNode(c.env.DB, link.node_id);
  if (!file || file.kind !== 'file' || !file.object_key) {
    return plainError('直链对应的文件不存在', 404);
  }

  const download = c.req.query('download') === '1';
  const headers = buildHeaders(file, download);

  if (c.req.method === 'HEAD') {
    const object = await c.env.BUCKET.head(file.object_key);
    if (!object) {
      return plainError('文件内容不存在', 404);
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
    return plainError('文件内容不存在', 404);
  }

  // 直链的完整 GET 视为一次下载，同时计入文件与直链的下载量。
  if (!rangeHeader) {
    const increment = c.env.DB.batch([
      c.env.DB.prepare(
        'UPDATE share_nodes SET download_count = download_count + 1 WHERE id = ?',
      ).bind(file.id),
      c.env.DB.prepare(
        'UPDATE share_direct_links SET download_count = download_count + 1 WHERE id = ?',
      ).bind(link.id),
    ]).catch((error) => {
      console.error('Failed to increment direct link download count', error);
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
