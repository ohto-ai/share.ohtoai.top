import { Cloud, LockKeyhole } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSite } from '../context/SiteContext';

export function SiteFooter() {
  const { settings } = useSite();
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="footer-inner page-container">
        <div className="footer-left">
          <span className="footer-brand">{settings.siteName}</span>
          <span className="footer-sep">·</span>
          <span>© {year}</span>
          {settings.footerText ? (
            <>
              <span className="footer-sep">·</span>
              <span>{settings.footerText}</span>
            </>
          ) : null}
        </div>
        <div className="footer-right">
          <span className="footer-storage">
            <Cloud size={13} aria-hidden />
            Cloudflare R2
          </span>
          <Link to="/admin" className="footer-admin">
            <LockKeyhole size={12} aria-hidden />
            管理
          </Link>
        </div>
      </div>
    </footer>
  );
}