import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AdminSession } from '../../shared/types';
import type { AdminIdentity, AppContext, Env } from '../env';
import {
  sha256Base64Url,
  signPayload,
  timingSafeEqualText,
  verifySignedPayload,
} from './crypto';
import { ApiError, isDevelopmentRequest } from './http';
import { ssoConfigured } from './sso';

const ADMIN_COOKIE = 'share_admin';
export const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface AdminCookiePayload {
  v: 1;
  sub: 'password' | 'sso';
  exp: number;
  /** 密码登录：当前密码的指纹，修改 ADMIN_PASSWORD 后旧会话立即失效。 */
  fp?: string;
  /** SSO 登录：授权服务器返回的邮箱。 */
  email?: string;
}

/**
 * 密码登录需要同时配置 ADMIN_PASSWORD 与 SESSION_SECRET。
 */
export function passwordLoginEnabled(env: Env): boolean {
  return Boolean(env.ADMIN_PASSWORD?.trim() && optionalSessionSecret(env));
}

function secureCookie(c: Context<AppContext>): boolean {
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return true;
  }
}

async function adminPasswordFingerprint(env: Env): Promise<string> {
  const secret = optionalSessionSecret(env);
  const password = env.ADMIN_PASSWORD?.trim();
  if (!secret || !password) return '';
  return sha256Base64Url(`${secret}:admin-password:${password}`);
}

async function readAdminCookie(
  c: Context<AppContext>,
): Promise<AdminIdentity | null> {
  const secret = optionalSessionSecret(c.env);
  if (!secret) return null;

  const token = getCookie(c, ADMIN_COOKIE);
  if (!token) return null;

  const payload = await verifySignedPayload<AdminCookiePayload>(
    token,
    secret,
  );
  if (!payload || payload.v !== 1) return null;

  if (payload.sub === 'sso') {
    if (typeof payload.email !== 'string' || !payload.email) return null;
    return { email: payload.email, dev: false };
  }

  if (payload.sub !== 'password' || typeof payload.fp !== 'string') {
    return null;
  }
  if (!passwordLoginEnabled(c.env)) return null;

  const fingerprint = await adminPasswordFingerprint(c.env);
  if (
    !fingerprint ||
    !(await timingSafeEqualText(payload.fp, fingerprint))
  ) {
    return null;
  }

  return { email: '密码登录', dev: false };
}

export async function issueAdminSession(
  c: Context<AppContext>,
): Promise<AdminIdentity> {
  const secret = getSessionSecret(c.env);
  const fingerprint = await adminPasswordFingerprint(c.env);
  if (!fingerprint) {
    throw new ApiError(403, '管理密码登录未启用', 'PASSWORD_LOGIN_DISABLED');
  }

  const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
  const token = await signPayload<AdminCookiePayload>(
    { v: 1, sub: 'password', exp: expiresAt, fp: fingerprint },
    secret,
  );
  setAdminCookie(c, token);

  return { email: '密码登录', dev: false };
}

/** SSO 只负责证明身份；登录成功后仍使用本应用自己的签名会话 Cookie。 */
export async function issueSsoAdminSession(
  c: Context<AppContext>,
  user: { sub: string; email?: string; name?: string },
): Promise<AdminIdentity> {
  const secret = getSessionSecret(c.env);
  const email = user.email?.trim() || user.sub;
  const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
  const token = await signPayload<AdminCookiePayload>(
    { v: 1, sub: 'sso', exp: expiresAt, email },
    secret,
  );
  setAdminCookie(c, token);
  return { email, dev: false };
}

function setAdminCookie(c: Context<AppContext>, token: string): void {
  setCookie(c, ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: secureCookie(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(ADMIN_SESSION_TTL_MS / 1000),
  });
}

export function clearAdminSession(c: Context<AppContext>): void {
  deleteCookie(c, ADMIN_COOKIE, { path: '/' });
}

export async function verifyAdminPassword(
  env: Env,
  password: string,
): Promise<boolean> {
  const expected = env.ADMIN_PASSWORD?.trim();
  const candidate = password.trim();
  if (!expected || !candidate) return false;
  return timingSafeEqualText(expected, candidate);
}

export async function resolveAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity> {
  const existingAdmin = await readAdminCookie(c);
  if (existingAdmin) return existingAdmin;

  if (isDevelopmentRequest(c)) {
    return { email: 'dev@localhost', dev: true };
  }

  if (passwordLoginEnabled(c.env) || ssoConfigured(c.env)) {
    throw new ApiError(
      401,
      '请使用 ohtoai SSO 或管理密码登录',
      'UNAUTHORIZED',
    );
  }

  throw new ApiError(
    503,
    '管理登录尚未配置：请设置 ADMIN_PASSWORD，或配置 ohtoai SSO',
    'ADMIN_AUTH_NOT_CONFIGURED',
  );
}

/**
 * 公开页面上的“管理员预览”身份：只接受密码登录会话，
 * 本地开发不会因为 dev 模式而改变访客视角。
 */
export async function getOptionalAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity | null> {
  return readAdminCookie(c);
}

export const requireAdmin: MiddlewareHandler<AppContext> = async (c, next) => {
  c.set('admin', await resolveAdmin(c));
  await next();
};

export function getSessionSecret(env: Env): string {
  const secret = env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new ApiError(
      503,
      'SESSION_SECRET 未配置或过短，请先使用 wrangler secret put 配置',
      'SECRET_NOT_CONFIGURED',
    );
  }
  return secret;
}

export function optionalSessionSecret(env: Env): string | null {
  const secret = env.SESSION_SECRET?.trim();
  return secret && secret.length >= 16 ? secret : null;
}

export function adminSession(admin: AdminIdentity): AdminSession {
  return {
    email: admin.email,
    dev: admin.dev,
  };
}