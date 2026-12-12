import { LibraryBig } from 'lucide-react';
import { Link, NavLink } from 'react-router-dom';
import { useSite } from '../context/SiteContext';
import { initials } from '../lib/format';
import { ThemeToggle } from './ThemeToggle';

export function SiteHeader() {
  const { settings } = useSite();

  return (
    <header className="site-header">
      <div className="header-inner page-container">
        <Link to="/" className="brand" aria-label="返回文件库首页">
          <span className="brand-mark" aria-hidden>
            {initials(settings.siteName)}
          </span>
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
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}