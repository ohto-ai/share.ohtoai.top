import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AdminSession } from '../../shared/types';
import type { AdminIdentity, AppContext, Env } from '../env';
import { ApiError, isDevelopmentRequest } from './http';

type Jwks = ReturnType<typeof createRemoteJWKSet>;

const jwksCache = new Map<string, Jwks>();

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
    };
  } catch {
    throw new ApiError(
      401,
      'Cloudflare Access 会话无效或已过期，请刷新页面重新登录',
      'UNAUTHORIZED',
    );
  }
}

export async function resolveAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity> {
  const state = accessConfigState(c.env);

  if (state === 'configured') {
    return verifyAccessToken(c);
  }
  if (state === 'partial') {
    throw new ApiError(
      503,
      'ACCESS_TEAM_DOMAIN 与 ACCESS_AUD 需要同时配置',
      'ACCESS_NOT_CONFIGURED',
    );
  }
  if (isDevelopmentRequest(c)) {
    return { email: 'dev@localhost', dev: true };
  }
  throw new ApiError(
    503,
    'Cloudflare Access 尚未配置，管理接口已禁用',
    'ACCESS_NOT_CONFIGURED',
  );
}

/**
 * 公开页面上的“管理员预览”身份：只接受真实 Access 身份，
 * 本地开发不会因为 dev 模式而改变访客视角。
 */
export async function getOptionalAdmin(
  c: Context<AppContext>,
): Promise<AdminIdentity | null> {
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
    logoutUrl:
      !admin.dev && teamDomain
        ? `${teamDomain}/cdn-cgi/access/logout`
        : null,
  };
}