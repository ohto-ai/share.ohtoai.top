import { Copy, Download } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { FileCard } from '../../shared/types';
import { useToast } from '../context/ToastContext';
import {
  copyText,
  downloadUrl,
  formatBytes,
  formatCount,
  formatCountExact,
  formatRelative,
  publicFileUrl,
} from '../lib/format';
import { FileTypeIcon } from './FileTypeIcon';

interface Props {
  file: FileCard;
}

export function FileRow({ file }: Props) {
  const toast = useToast();

  const handleCopy = async () => {
    try {
      await copyText(publicFileUrl(file.id));
      toast.success('文件链接已复制');
    } catch {
      toast.error('复制失败，请手动复制地址栏链接');
    }
  };

  return (
    <div className="file-row">
      <FileTypeIcon name={file.name} contentType={file.contentType} />
      <div className="file-main">
        <Link to={`/v/${file.id}`} className="file-name" title={file.name}>
          {file.name}
        </Link>
        <div className="file-meta">
          <span>{formatBytes(file.size)}</span>
          <span className="meta-dot">·</span>
          <span>{formatRelative(file.updatedAt)}</span>
          <span className="meta-dot">·</span>
          <span title={`${formatCountExact(file.downloadCount)} 次下载`}>
            {formatCount(file.downloadCount)} 次下载
          </span>
        </div>
        {file.description ? (
          <p className="file-description">{file.description}</p>
        ) : null}
      </div>
      <div className="file-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={handleCopy}
          title="复制文件链接"
          aria-label={`复制 ${file.name} 的链接`}
        >
          <Copy size={16} />
        </button>
        <a
          className="icon-btn"
          href={downloadUrl(file.id)}
          title="下载文件"
          aria-label={`下载 ${file.name}`}
          download
        >
          <Download size={16} />
        </a>
      </div>
    </div>
  );
}