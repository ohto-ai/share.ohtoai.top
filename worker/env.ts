export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  /** Workers AI 绑定，供 AI 生成文件 / 文件夹说明使用；未绑定时对应接口返回 503。 */
  AI?: Ai;
  SESSION_SECRET?: string;
  /** 仅在本地 .dev.vars 中设置为 "true"，生产环境不要配置。 */
  DEV_MODE?: string;

  /** ohtoai SSO 管理端登录。 */
  SSO_ISSUER?: string;
  SSO_CLIENT_ID?: string;
  SSO_CLIENT_SECRET?: string;
  SSO_REDIRECT_URI?: string;
  SSO_INTERNAL_SECRET?: string;
  SSO_STATE_SECRET?: string;
  SSO_ALLOWED_RETURN_ORIGINS?: string;
  SSO_ALLOW_PUBLIC_FALLBACK?: string;
  SSO_AUTH?: Fetcher;
}

export interface AdminIdentity {
  email: string;
  name?: string;
  dev: boolean;
  /** SSO account id (`sub`), used for live permission checks. */
  userId?: string;
}

export interface AppVariables {
  admin: AdminIdentity;
}

export type AppContext = {
  Bindings: Env;
  Variables: AppVariables;
};