import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Breadcrumb } from '../../shared/types';
import type { AppContext, Env } from '../env';
import { optionalSessionSecret } from './auth';
import { signPayload, verifySignedPayload } from './crypto';
import type { NodeRow } from './db';

const GRANT_COOKIE = 'share_grants';
export const GRANT_TTL_MS = 12 * 60 * 60 * 1000;
const COOKIE_TTL_SECONDS = 7 * 24 * 60 * 60;

export type Grants = Record<string, number>;

interface GrantPayload {
  v: 1;
  g: Grants;
  exp: number;
}

function secureCookie(c: Context<AppContext>): boolean {
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return true;
  }
}

function pruneGrants(grants: Grants): Grants {
  const now = Date.now();
  const entries = Object.entries(grants)
    .filter(([, expiresAt]) => Number.isFinite(expiresAt) && expiresAt > now)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50);
  return Object.fromEntries(entries);
}

export async function readGrants(
  c: Context<AppContext>,
  env: Env,
): Promise<Grants> {
  const secret = optionalSessionSecret(env);
  if (!secret) return {};

  const token = getCookie(c, GRANT_COOKIE);
  if (!token) return {};

  const payload = await verifySignedPayload<GrantPayload>(token, secret);
  if (!payload || payload.v !== 1 || !payload.g || typeof payload.g !== 'object') {
    return {};
  }

  const now = Date.now();
  return Object.fromEntries(
    Object.entries(payload.g).filter(
      ([, expiresAt]) =>
        typeof expiresAt === 'number' && expiresAt > now,
    ),
  );
}

export function hasGrant(grants: Grants, folderId: string): boolean {
  return typeof grants[folderId] === 'number' && grants[folderId] > Date.now();
}

export async function writeGrants(
  c: Context<AppContext>,
  grants: Grants,
  secret: string,
): Promise<void> {
  const payload: GrantPayload = {
    v: 1,
    g: pruneGrants(grants),
    exp: Date.now() + COOKIE_TTL_SECONDS * 1000,
  };
  const token = await signPayload(payload, secret);
  setCookie(c, GRANT_COOKIE, token, {
    httpOnly: true,
    secure: secureCookie(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: COOKIE_TTL_SECONDS,
  });
}

export type AccessEvaluation =
  | { status: 'ok' }
  | { status: 'private' }
  | { status: 'locked'; node: NodeRow };

export function evaluateChain(
  chain: NodeRow[],
  isAdmin: boolean,
  grants: Grants,
): AccessEvaluation {
  if (isAdmin) return { status: 'ok' };

  for (const node of chain) {
    if (node.visibility === 'private') {
      return { status: 'private' };
    }
    if (node.visibility === 'password' && !hasGrant(grants, node.id)) {
      return { status: 'locked', node };
    }
  }
  return { status: 'ok' };
}

export function toBreadcrumbs(chain: NodeRow[]): Breadcrumb[] {
  return chain.map((node) => ({ id: node.id, name: node.name }));
}