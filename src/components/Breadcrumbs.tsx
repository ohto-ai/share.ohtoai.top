import { ChevronRight, Home } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Breadcrumb } from '../../shared/types';

interface Props {
  items: Breadcrumb[];
  current?: string;
  rootTo?: string;
  rootLabel?: string;
  linkFor?: (id: string) => string;
}

export function Breadcrumbs({
  items,
  current,
  rootTo = '/',
  rootLabel = '首页',
  linkFor = (id) => `/f/${id}`,
}: Props) {
  return (
    <nav className="breadcrumbs" aria-label="面包屑">
      <Link to={rootTo} className="crumb crumb-root">
        <Home size={13} aria-hidden />
        <span>{rootLabel}</span>
      </Link>
      {items.map((item) => (
        <span className="crumb-group" key={item.id}>
          <ChevronRight size={13} className="crumb-sep" aria-hidden />
          <Link to={linkFor(item.id)} className="crumb" title={item.name}>
            {item.name}
          </Link>
        </span>
      ))}
      {current ? (
        <span className="crumb-group">
          <ChevronRight size={13} className="crumb-sep" aria-hidden />
          <span className="crumb crumb-current" title={current}>
            {current}
          </span>
        </span>
      ) : null}
    </nav>
  );
}