import {
  ArrowLeft,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import type { AdminSession } from '../../shared/types';
import AdminWorkspace from './admin/AdminWorkspace';
import { LogoMark } from '../components/LogoMark';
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
          {icon === 'login' ? (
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
  const [ssoError] = useState(() => {
    const error = new URLSearchParams(window.location.search).get('sso_error');
    if (!error) return '';
    if (error === 'no_permission') {
      return '当前账户没有管理后台权限，请联系管理员分配权限组。';
    }
    return `SSO 登录失败：${error}`;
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

  if (loading) {
    return (
      <div className="admin-gate">
        <div className="gate-card gate-loading">
          <LogoMark className="gate-brand-mark" size={44} />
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
        title="SSO 尚未配置"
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
            <code>wrangler secret put SESSION_SECRET</code>{' '}
            设置至少 16 个字符的会话签名密钥。
          </li>
          <li>
            <code>SSO_CLIENT_SECRET</code>、<code>SSO_INTERNAL_SECRET</code>、
            <code>SSO_STATE_SECRET</code> 三个 Secret 也要配置。
          </li>
          <li>重新部署 Worker 后访问本页。</li>
        </ol>
      </AdminGate>
    );
  }

  if (error.status === 403) {
    return (
      <AdminGate
        icon="shield"
        title="没有管理权限"
        message={error.message}
        actions={
          <>
            <Link to="/" className="btn btn-secondary">
              <ArrowLeft size={15} />
              返回文件库
            </Link>
            <a
              className="btn btn-primary"
              href="https://sso.ohtoai.top/account"
            >
              管理 SSO 账号
            </a>
          </>
        }
      />
    );
  }

  if (error.status === 401) {
    return (
      <AdminGate
        icon="login"
        title="登录管理后台"
        message="使用 ohtoai 统一身份登录。管理密码入口已移除。"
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