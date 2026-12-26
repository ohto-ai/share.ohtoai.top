import { LibraryBig } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Link, NavLink } from 'react-router-dom';
import { useSite } from '../context/SiteContext';
import { LogoMark } from './LogoMark';
import { ThemeToggle } from './ThemeToggle';

interface HeaderAccount {
  email: string;
  name?: string | null;
  avatarUrl?: string | null;
  authorized?: boolean;
}

export function SiteHeader() {
  const { settings } = useSite();
  const [account, setAccount] = useState<HeaderAccount | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/sso/session', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (active && data && data.authenticated) {
          setAccount(data as HeaderAccount);
        }
      })
      .catch(() => {
        // Public visitors simply have no account chip.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setAvatarFailed(false);
  }, [account?.avatarUrl]);

  const accountLabel = account ? account.name || account.email : '';
  const showAvatar = Boolean(account?.avatarUrl) && !avatarFailed;

  return (
    <header className="site-header">
      <div className="header-inner page-container">
        <Link to="/" className="brand" aria-label="返回文件库首页">
          <LogoMark className="brand-mark" />
          <span className="brand-copy">
            <span className="brand-name">{settings.siteName}</span>
            <span className="brand-sub">PERSONAL ARCHIVE</span>
          </span>
        </Link>

        <nav className="header-actions" aria-label="站点导航">
          <NavLink
            to="/"
            end
            aria-label="文件库首页"
            className={({ isActive }) =>
              `header-link${isActive ? ' active' : ''}`
            }
          >
            <LibraryBig size={16} aria-hidden />
            <span>文件库</span>
          </NavLink>
          {account ? (
            <span
              className={`header-account${account.authorized === false ? ' is-forbidden' : ''}`}
              title={
                account.authorized === false
                  ? `${account.email} · 没有管理权限`
                  : `ohtoai SSO · ${account.email}`
              }
            >
              {showAvatar ? (
                <img
                  className="header-account-avatar"
                  src={account.avatarUrl ?? ''}
                  alt=""
                  width={28}
                  height={28}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <span className="header-account-avatar header-account-fallback" aria-hidden>
                  {(accountLabel || '?').trim().charAt(0).toUpperCase()}
                </span>
              )}
              <span className="header-account-email">{account.email}</span>
            </span>
          ) : null}
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}