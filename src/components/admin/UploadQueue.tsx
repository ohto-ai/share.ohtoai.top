import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  RotateCcw,
  UploadCloud,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { UploadItem } from '../../hooks/useUploads';
import { formatBytes } from '../../lib/format';

interface Props {
  items: UploadItem[];
  activeCount: number;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onClearFinished: () => void;
}

function statusText(item: UploadItem): string {
  switch (item.status) {
    case 'queued':
      return '等待中';
    case 'uploading':
      return `上传中 ${Math.round(item.progress * 100)}%`;
    case 'done':
      return '已完成';
    case 'error':
      return '上传失败';
    case 'cancelled':
      return '已取消';
    default:
      return '';
  }
}

export function UploadQueue({
  items,
  activeCount,
  onCancel,
  onRetry,
  onClearFinished,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);

  if (items.length === 0) return null;

  return (
    <div className={`upload-queue${collapsed ? ' is-collapsed' : ''}`}>
      <header className="upload-queue-head">
        <div className="upload-queue-title">
          <span className="upload-queue-icon" aria-hidden>
            <UploadCloud size={16} />
          </span>
          <div>
            <strong>上传队列</strong>
            <span>
              {activeCount > 0
                ? `${activeCount} 项进行中`
                : `${items.length} 项记录`}
            </span>
          </div>
        </div>
        <div className="upload-queue-actions">
          {activeCount === 0 ? (
            <button
              type="button"
              className="text-button"
              onClick={onClearFinished}
            >
              清空
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={() => setCollapsed((current) => !current)}
            aria-label={collapsed ? '展开上传队列' : '收起上传队列'}
          >
            {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </header>

      {!collapsed ? (
        <div className="upload-queue-list">
          {items.map((item) => (
            <div className={`upload-item status-${item.status}`} key={item.id}>
              <span className="upload-item-state" aria-hidden>
                {item.status === 'done' ? (
                  <Check size={14} />
                ) : item.status === 'error' ? (
                  <AlertCircle size={14} />
                ) : item.status === 'uploading' || item.status === 'queued' ? (
                  <Loader2
                    size={14}
                    className={item.status === 'uploading' ? 'spin' : undefined}
                  />
                ) : (
                  <X size={14} />
                )}
              </span>
              <div className="upload-item-main">
                <div className="upload-item-top">
                  <span className="upload-item-name" title={item.fileName}>
                    {item.fileName}
                  </span>
                  <span className="upload-item-size">
                    {formatBytes(item.size)}
                  </span>
                </div>
                <div className="upload-progress-track" aria-hidden>
                  <span
                    className="upload-progress-bar"
                    style={{ width: `${Math.round(item.progress * 100)}%` }}
                  />
                </div>
                <div className="upload-item-bottom">
                  <span className="upload-item-status">
                    {statusText(item)}
                    {item.error ? `：${item.error}` : ''}
                  </span>
                  {item.status === 'uploading' || item.status === 'queued' ? (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => onCancel(item.id)}
                    >
                      取消
                    </button>
                  ) : item.status === 'error' ||
                    item.status === 'cancelled' ? (
                    <button
                      type="button"
                      className="text-button text-button-icon"
                      onClick={() => onRetry(item.id)}
                    >
                      <RotateCcw size={12} />
                      重试
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}