import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppContext } from './env';
import { ApiError, isCrossSiteMutation } from './lib/http';
import adminRoutes from './routes/admin';
import directRoutes from './routes/direct';
import publicRoutes from './routes/public';
import uploadRoutes from './routes/upload';

type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 416 | 429 | 500 | 503;

const app = new Hono<AppContext>();

app.use('/api/*', async (c, next) => {
  if (isCrossSiteMutation(c)) {
    throw new ApiError(403, '跨站请求被拒绝', 'CROSS_SITE_REQUEST');
  }

  await next();

  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
  if (!c.res.headers.has('Cache-Control')) {
    c.header('Cache-Control', 'private, no-store');
  }
});

app.options('/api/*', (c) => c.body(null, 204));

app.get('/api/health', (c) => {
  return c.json({ ok: true, time: Date.now() });
});


app.route('/api/admin', adminRoutes);
app.route('/api/upload', uploadRoutes);
app.route('/api', publicRoutes);
app.route('/', directRoutes);

app.notFound((c) => {
  return c.json({ error: '接口不存在', code: 'NOT_FOUND' }, 404);
});

app.onError((error, c) => {
  if (error instanceof ApiError) {
    const body: Record<string, unknown> = { error: error.message };
    if (error.code) body.code = error.code;
    if (error.extra) Object.assign(body, error.extra);
    return c.json(body, error.status as ErrorStatus);
  }

  if (error instanceof HTTPException) {
    return c.json(
      { error: error.message || '请求失败', code: 'HTTP_ERROR' },
      error.status as ErrorStatus,
    );
  }

  console.error('Unhandled error', error);
  return c.json(
    { error: '服务器内部错误', code: 'INTERNAL' },
    500,
  );
});

export default app;