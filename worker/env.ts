import type { AdminAuthMethod } from '../shared/types';

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** 可选：管理后台密码登录。设置后可以完全不依赖 Cloudflare Access。 */
  ADMIN_PASSWORD?: string;
  /** 仅在本地 .dev.vars 中设置为 "true"，生产环境不要配置。 */
  DEV_MODE?: string;
}

export interface AdminIdentity {
  email: string;
  dev: boolean;
  method: AdminAuthMethod;
}

export interface AppVariables {
  admin: AdminIdentity;
}

export type AppContext = {
  Bindings: Env;
  Variables: AppVariables;
};