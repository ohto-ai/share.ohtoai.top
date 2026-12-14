import {
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import type { AdminSession } from '../../shared/types';
import AdminWorkspace from './admin/AdminWorkspace';
import { useSite } from '../context/SiteContext';
import { ApiError, api, errorMessage, isApiError } from '../lib/api';

interface GateProps {
  icon: 'shield' | 'login' | 'error';
  title: string;
  message: string;
  children?: ReactNode;
  actions: ReactNode;
}

function AdminGate({ icon, title, message, children, actions }: GateProps) {
  return (
    <div className="admin-gate">
      <div className="gate-card">
        <span className={`gate-icon gate-icon-${icon}`} aria-hidden>
          {icon === 'shield' ? (
            <ShieldAlert size={26} />
          ) : icon === 'login' ? (
            <ShieldCheck size={26} />
          ) : (
            <ShieldAlert size={26} />
          )}
        </span>
        <span className="eyebrow">ADMIN LOGIN</span>
        <h1>{title}</h1>
        <p className="gate-message">{message}</p>
        {children}
        <div className="gate-actions">{actions}</div>
      </div>
    </div>
  );
}

export default function AdminPage() {
  const { settings } = useSite();
  const [session, setSession] = useState<AdminSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [ssoError] = useState(() => {
    const error = new URLSearchParams(window.location.search).get('sso_error');
    return error ? `SSO 登录失败：${error}` : '';
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSession(await api.admin.session());
    } catch (caught) {
      setSession(null);
      setError(
        isApiError(caught)
          ? caught
          : new ApiError(500, errorMessage(caught)),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    document.title = `管理后台 · ${settings.siteName}`;
  }, [settings.siteName]);

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!password.trim() || passwordBusy) return;

    setPasswordBusy(true);
    setPasswordError('');
    try {
      const next = await api.admin.login(password);
      setSession(next);
      setError(null);
      setPassword('');
    } catch (caught) {
      if (
        isApiError(caught) &&
        caught.status === 429 &&
        caught.data?.retryAfter
      ) {
        setPasswordError(
          `${errorMessage(caught)}（约 ${caught.data.retryAfter} 秒）`,
        );
      } else {
        setPasswordError(errorMessage(caught));
      }
    } finally {
      setPasswordBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="admin-gate">
        <div className="gate-card gate-loading">
          <span className="gate-brand-mark">A</span>
          <Loader2 size={20} className="spin" />
          <p>正在验证管理身份…</p>
        </div>
      </div>
    );
  }

  if (session) {
    return <AdminWorkspace session={session} />;
  }

  if (!error) {
    return null;
  }

  if (error.status === 503) {
    return (
      <AdminGate
        icon="shield"
        title="需要配置管理密码"
        message={error.message}
        actions={
          <>
            <Link to="/" className="btn btn-secondary">
              <ArrowLeft size={15} />
              返回文件库
            </Link>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void load()}
            >
              <RefreshCw size={15} />
              重新验证
            </button>
          </>
        }
      >
        <ol className="gate-steps">
          <li>
            <code>wrangler secret put ADMIN_PASSWORD</code>{' '}
            设置管理密码。
          </li>
          <li>
            <code>wrangler secret put SESSION_SECRET</code>{' '}
            设置至少 16 个字符的签名密钥。
          </li>
          <li>重新部署 Worker 后访问本页。</li>
        </ol>
        <p className="gate-note">
          本地 .dev.vars 中同时设置 <code>DEV_MODE=true</code>{' '}
          且请求不经过 Cloudflare 边缘时，才会进入开发管理模式；生产环境请勿设置该变量。
        </p>
      </AdminGate>
    );
  }

  if (error.status === 401) {
    return (
      <AdminGate
        icon="login"
        title="登录管理后台"
        message="使用 ohtoai 统一身份登录，或输入管理密码。"
        actions={
          <Link to="/" className="btn btn-secondary">
            <ArrowLeft size={15} />
            返回文件库
          </Link>
        }
      >
        {ssoError ? (
          <div className="form-error" role="alert">
            {ssoError}
          </div>
        ) : null}
        <a
          className="btn btn-primary btn-block"
          href="/api/admin/sso/login?return_to=%2Fadmin"
        >
          <ShieldCheck size={16} />
          使用 ohtoai SSO 登录
        </a>
        <p
          className="gate-note"
          style={{ textAlign: 'center', margin: '16px 0 2px' }}
        >
          或使用管理密码
        </p>
        <form className="gate-form" onSubmit={handleLogin}>
          <label className="field-label" htmlFor="admin-password">
            管理密码
          </label>
          <div className="password-field">
            <span className="password-field-icon" aria-hidden>
              <LockKeyhole size={16} />
            </span>
            <input
              id="admin-password"
              type={passwordVisible ? 'text' : 'password'}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (passwordError) setPasswordError('');
              }}
              placeholder="输入管理密码"
              autoComplete="current-password"
              autoFocus
              disabled={passwordBusy}
            />
            <button
              type="button"
              className="password-eye"
              onClick={() => setPasswordVisible((current) => !current)}
              aria-label={passwordVisible ? '隐藏密码' : '显示密码'}
              tabIndex={-1}
            >
              {passwordVisible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>

          {passwordError ? (
            <div className="form-error" role="alert">
              {passwordError}
            </div>
          ) : null}

          <button
            type="submit"
            className="btn btn-primary btn-block"
            disabled={passwordBusy || !password.trim()}
          >
            {passwordBusy ? (
              <>
                <Loader2 size={16} className="spin" />
                正在验证…
              </>
            ) : (
              '登录'
            )}
          </button>
        </form>
      </AdminGate>
    );
  }

  if (error.status === 0) {
    return (
      <AdminGate
        icon="error"
        title="无法连接管理接口"
        message={error.message}
        actions={
          <>
            <Link to="/" className="btn btn-secondary">
              <ArrowLeft size={15} />
              返回文件库
            </Link>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void load()}
            >
              <RefreshCw size={15} />
              重试
            </button>
          </>
        }
      />
    );
  }

  return (
    <AdminGate
      icon="error"
      title="无法打开管理后台"
      message={error.message}
      actions={
        <>
          <Link to="/" className="btn btn-secondary">
            <ArrowLeft size={15} />
            返回文件库
          </Link>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void load()}
          >
            <RefreshCw size={15} />
            重试
          </button>
        </>
      }
    />
  );
}