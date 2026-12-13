import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AdminSession } from '../../shared/types';
import type { AdminIdentity, AppContext, Env } from '../env';
import {
  sha256Base64Url,
  signPayload,
  timingSafeEqualText,
  verifySignedPayload,
} from './crypto';
import { ApiError, isDevelopmentRequest } from './http';

type Jwks = ReturnType<typeof createRemoteJWKSet>;

const jwksCache = new Map<string, Jwks>();

const ADMIN_COOKIE = 'share_admin';
export const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface AdminCookiePayload {
  v: 1;
  sub: 'password';
  exp: number;
  /** 当前密码的指纹，修改 ADMIN_PASSWORD 后旧会话立即失效。 */
  fp: string;
}

export type AccessConfigState = 'configured' | 'missing' | 'partial';

export function normalizeTeamDomain(value: string | undefined): string {
  if (!value) return '';
  let domain = value.trim().replace(/\/+$/g, '');
  if (!domain) return '';
  if (!/^https?:\/\//i.test(domain)) {
    domain = `https://${domain}`;
  }
  return domain;
}

export function accessAudiences(env: Env): string[] {
  return (env.ACCESS_AUD ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export function accessConfigState(env: Env): AccessConfigState {
  const team = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN);
  const aud = accessAudiences(env);
  if (team && aud.length > 0) return 'configured';
  if (!team && aud.length === 0) return 'missing';
  return 'partial';
}

function getJwks(teamDomain: string): Jwks {
  const cached = jwksCache.get(teamDomain);
  if (cached) return cached;
  const jwks = createRemoteJWKSet(
    new URL(`${teamDomain}/cdn-cgi/access/certs`),
  );
  jwksCache.set(teamDomain, jwks);
  return jwks;
}

function accessToken(c: Context<AppContext>): string | null {
  const header = c.req.header('cf-access-jwt-assertion');
  if (header) return header;
  return getCookie(c, 'CF_Authorization') ?? null;
}

async function verifyAccessToken(
  c: Context<AppContext>,
): Promise<AdminIdentity> {
  const teamDomain = normalizeTeamDomain(c.env.ACCESS_TEAM_DOMAIN);
  const audiences = accessAudiences(c.env);
  const token = accessToken(c);

  if (!teamDomain || audiences.length === 0) {
    throw new ApiError(
      503,
      'Cloudflare Access 尚未配置完整',
      'ACCESS_NOT_CONFIGURED',
    );
  }
  if (!token) {
    throw new ApiError(401, '需要通过 Cloudflare Access 登录', 'UNAUTHORIZED');
  }

  try {
    const { payload } = await jwtVerify(token, getJwks(teamDomain), {
      issuer: teamDomain,
      audience: audiences.length === 1 ? audiences[0] : audiences,
    });
    return {
      email:
        typeof payload.email === 'string' && payload.email.length > 0
          ? payload.email
          : 'access-user',
      dev: false,
      method: 'access',
    };
  } catch {
    throw new ApiError(
      401,
      'Cloudflare Access 会话无效或已过期，请刷新页面重新登录',
      'UNAUTHORIZED',
    );
  }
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

async function readPasswordAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity | null> {
  if (!passwordLoginEnabled(c.env)) return null;
  const secret = optionalSessionSecret(c.env);
  if (!secret) return null;

  const token = getCookie(c, ADMIN_COOKIE);
  if (!token) return null;

  const payload = await verifySignedPayload<AdminCookiePayload>(
    token,
    secret,
  );
  if (
    !payload ||
    payload.v !== 1 ||
    payload.sub !== 'password' ||
    typeof payload.fp !== 'string'
  ) {
    return null;
  }

  const fingerprint = await adminPasswordFingerprint(c.env);
  if (
    !fingerprint ||
    !(await timingSafeEqualText(payload.fp, fingerprint))
  ) {
    return null;
  }

  return { email: '密码登录', dev: false, method: 'password' };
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

  setCookie(c, ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: secureCookie(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(ADMIN_SESSION_TTL_MS / 1000),
  });

  return { email: '密码登录', dev: false, method: 'password' };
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

function adminAuthRequired(env: Env, message?: string): ApiError {
  const passwordAuth = passwordLoginEnabled(env);
  const accessAuth = accessConfigState(env) === 'configured';
  const defaultMessage = passwordAuth
    ? accessAuth
      ? '请登录管理后台'
      : '请输入管理密码以进入管理后台'
    : '需要通过 Cloudflare Access 登录';

  return new ApiError(401, message ?? defaultMessage, 'UNAUTHORIZED', {
    passwordAuth,
    accessAuth,
  });
}

export async function resolveAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity> {
  // 密码登录 Cookie 与 Access 身份相互独立，任一有效即可。
  const passwordAdmin = await readPasswordAdmin(c);
  if (passwordAdmin) return passwordAdmin;

  const state = accessConfigState(c.env);

  if (state === 'configured') {
    if (!accessToken(c)) {
      throw adminAuthRequired(c.env);
    }
    try {
      return await verifyAccessToken(c);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        throw adminAuthRequired(c.env, error.message);
      }
      throw error;
    }
  }

  if (state === 'partial') {
    if (passwordLoginEnabled(c.env)) {
      throw adminAuthRequired(c.env);
    }
    throw new ApiError(
      503,
      'ACCESS_TEAM_DOMAIN 与 ACCESS_AUD 需要同时配置',
      'ACCESS_NOT_CONFIGURED',
    );
  }

  if (isDevelopmentRequest(c)) {
    return { email: 'dev@localhost', dev: true, method: 'dev' };
  }

  if (passwordLoginEnabled(c.env)) {
    throw adminAuthRequired(c.env);
  }

  throw new ApiError(
    503,
    '尚未配置管理登录方式：请配置 Cloudflare Access 或 ADMIN_PASSWORD',
    'ACCESS_NOT_CONFIGURED',
  );
}

/**
 * 公开页面上的“管理员预览”身份：接受 Access 身份或密码登录会话，
 * 本地开发不会因为 dev 模式而改变访客视角。
 */
export async function getOptionalAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity | null> {
  const passwordAdmin = await readPasswordAdmin(c);
  if (passwordAdmin) return passwordAdmin;
  if (accessConfigState(c.env) !== 'configured') return null;
  if (!accessToken(c)) return null;
  try {
    return await verifyAccessToken(c);
  } catch {
    return null;
  }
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

export function adminSession(env: Env, admin: AdminIdentity): AdminSession {
  const teamDomain = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN);
  return {
    email: admin.email,
    dev: admin.dev,
    method: admin.method,
    logoutUrl:
      admin.method === 'access' && teamDomain
        ? `${teamDomain}/cdn-cgi/access/logout`
        : null,
  };
}