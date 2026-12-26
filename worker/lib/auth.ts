import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AdminSession } from '../../shared/types';
import type { AdminIdentity, AppContext, Env } from '../env';
import { sha256Hex, signPayload, verifySignedPayload } from './crypto';
import { ApiError } from './http';
import { checkSsoUserPermission, ssoConfigured } from './sso';

const ADMIN_COOKIE = 'share_admin';
const AVATAR_BASE_URL = 'https://avatar.ohtoai.top';

interface AdminCookiePayload {
  v: 2;
  sub: 'sso';
  exp: number;
  email: string;
  name?: string;
  /** SSO account id; admin permission is re-checked against SSO. */
  userId: string;
}

export function adminPermission(env: Env): string {
  const clientId = env.SSO_CLIENT_ID?.trim() || 'share';
  return `${clientId}:admin:access`;
}

export async function hasAdminPermission(
  env: Env,
  user: { sub?: string; permissions?: string[] },
): Promise<boolean> {
  const required = adminPermission(env);
  if (user.permissions?.some((granted) =>
    granted === '*' ||
    granted === required ||
    (granted.endsWith(':*') && required.startsWith(granted.slice(0, -1)))
  )) {
    return true;
  }
  return checkSsoUserPermission(env, user.sub, required);
}

function secureCookie(c: Context<AppContext>): boolean {
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return true;
  }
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
  if (
    !payload ||
    payload.v !== 2 ||
    payload.sub !== 'sso' ||
    typeof payload.userId !== 'string' ||
    !payload.userId ||
    typeof payload.email !== 'string' ||
    !payload.email
  ) {
    return null;
  }

  return {
    email: payload.email,
    name:
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim()
        : undefined,
    userId: payload.userId,
    dev: false,
  };
}

/** SSO 只负责证明身份；登录成功后仍使用本应用自己的签名会话 Cookie。 */
export async function readAdminIdentity(
  c: Context<AppContext>,
): Promise<AdminIdentity | null> {
  return readAdminCookie(c);
}

export async function adminIdentityHasAccess(
  env: Env,
  admin: AdminIdentity,
): Promise<boolean> {
  return checkSsoUserPermission(env, admin.userId, adminPermission(env));
}

export async function issueSsoAdminSession(
  c: Context<AppContext>,
  user: { sub: string; email?: string; name?: string },
  sessionExpiresAt: number,
): Promise<AdminIdentity> {
  const secret = getSessionSecret(c.env);
  const email = user.email?.trim() || user.sub;
  const name = user.name?.trim() || undefined;
  const now = Date.now();
  const expiresAt = sessionExpiresAt * 1000;
  const token = await signPayload<AdminCookiePayload>(
    { v: 2, sub: 'sso', exp: expiresAt, email, name, userId: user.sub },
    secret,
  );
  setCookie(c, ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: secureCookie(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.max(60, Math.floor((expiresAt - now) / 1000)),
  });
  return { email, name, userId: user.sub, dev: false };
}

export function clearAdminSession(c: Context<AppContext>): void {
  deleteCookie(c, ADMIN_COOKIE, { path: '/' });
}

export async function resolveAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity> {
  const existingAdmin = await readAdminCookie(c);
  if (existingAdmin) {
    if (existingAdmin.dev) return existingAdmin;
    if (
      await checkSsoUserPermission(
        c.env,
        existingAdmin.userId,
        adminPermission(c.env),
      )
    ) {
      return existingAdmin;
    }
    throw new ApiError(
      403,
      `当前账户${existingAdmin.email ? `（${existingAdmin.email}）` : ''}已登录，但没有管理后台权限，请联系管理员分配权限组`,
      'FORBIDDEN',
    );
  }

  if (ssoConfigured(c.env)) {
    throw new ApiError(401, '请使用 ohtoai SSO 登录', 'UNAUTHORIZED');
  }

  throw new ApiError(
    503,
    '管理登录尚未配置：请配置 ohtoai SSO',
    'ADMIN_AUTH_NOT_CONFIGURED',
  );
}

/** 公开页面上的“管理员预览”身份，只接受仍有管理权限的 SSO 登录会话。 */
export async function getOptionalAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity | null> {
  const admin = await readAdminCookie(c);
  if (!admin) return null;
  if (admin.dev) return admin;
  const allowed = await checkSsoUserPermission(
    c.env,
    admin.userId,
    adminPermission(c.env),
  );
  return allowed ? admin : null;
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

export async function adminSession(
  admin: AdminIdentity,
): Promise<AdminSession> {
  const normalizedEmail = admin.email.trim().toLowerCase();
  const avatarUrl = normalizedEmail
    ? `${AVATAR_BASE_URL}/avatar/${await sha256Hex(normalizedEmail)}?s=96&d=identicon`
    : null;
  return {
    email: admin.email,
    name: admin.name,
    avatarUrl,
    dev: admin.dev,
  };
}