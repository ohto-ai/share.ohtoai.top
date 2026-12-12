import { ArrowLeft } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useSite } from '../context/SiteContext';

export default function NotFoundPage() {
  const { settings } = useSite();

  useEffect(() => {
    document.title = `页面不存在 · ${settings.siteName}`;
  }, [settings.siteName]);

  return (
    <div className="page-container not-found">
      <span className="not-found-code">404</span>
      <h1>这里没有你要找的东西</h1>
      <p>地址可能已经改变，或者对应内容已经不对外公开。</p>
      <Link to="/" className="btn btn-primary">
        <ArrowLeft size={16} />
        返回文件库
      </Link>
    </div>
  );
}