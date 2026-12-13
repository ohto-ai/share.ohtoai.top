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

function AccessGate({ icon, title, message, children, actions }: GateProps) {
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
        <span className="eyebrow">ADMIN ACCESS</span>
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
      <AccessGate
        icon="shield"
        title="需要配置管理登录方式"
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
            <strong>密码登录</strong>：用{' '}
            <code>wrangler secret put ADMIN_PASSWORD</code>{' '}
            设置管理密码（并确保已设置 <code>SESSION_SECRET</code>）。
          </li>
          <li>
            <strong>Cloudflare Access</strong>：在 Zero Trust → Access →
            Applications 新建 Self-hosted 应用，并添加 <code>/admin</code> 与{' '}
            <code>/api/admin</code> 两个路径。
          </li>
          <li>
            选择 Access 时，在 Worker 中设置{' '}
            <code>ACCESS_TEAM_DOMAIN</code> 与 <code>ACCESS_AUD</code>{' '}
            后重新部署。
          </li>
        </ol>
        <p className="gate-note">
          本地 .dev.vars 中同时设置 <code>DEV_MODE=true</code>{' '}
          且请求不经过 Cloudflare 边缘时，才会进入开发管理模式；生产环境请勿设置该变量。
        </p>
      </AccessGate>
    );
  }

  if (error.status === 401 && error.data?.passwordAuth) {
    const accessConfigured = error.data.accessAuth === true;

    return (
      <AccessGate
        icon="login"
        title="登录管理后台"
        message={
          accessConfigured
            ? '输入管理密码；如果浏览器已通过 Cloudflare Access 验证，也可以刷新页面重试。'
            : '输入管理密码以进入管理后台。'
        }
        actions={
          <>
            <Link to="/" className="btn btn-secondary">
              <ArrowLeft size={15} />
              返回文件库
            </Link>
            {accessConfigured ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => window.location.reload()}
              >
                <RefreshCw size={15} />
                使用 Cloudflare Access
              </button>
            ) : null}
          </>
        }
      >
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
      </AccessGate>
    );
  }

  if (error.status === 0) {
    return (
      <AccessGate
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

  if (error.status === 401) {
    return (
      <AccessGate
        icon="login"
        title="等待 Cloudflare Access 验证"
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
              onClick={() => window.location.reload()}
            >
              <RefreshCw size={15} />
              重新验证
            </button>
          </>
        }
      >
        <div className="gate-hint">
          <p>
            请确认浏览器已经通过 Cloudflare Access 登录，并且你的邮箱在应用的
            Allow 策略中。
          </p>
          <p>
            如果刚刚登录过，刷新页面即可。管理 API 会再次校验 Access JWT。
          </p>
        </div>
      </AccessGate>
    );
  }

  return (
    <AccessGate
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