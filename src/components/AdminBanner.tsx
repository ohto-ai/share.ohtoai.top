import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';

export function AdminBanner() {
  return (
    <div className="admin-preview-banner">
      <span className="admin-preview-label">
        <ShieldCheck size={15} aria-hidden />
        管理员预览模式
      </span>
      <Link to="/admin">返回管理后台</Link>
    </div>
  );
}