import {
  Copy,
  Link2,
  Loader2,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type {
  AdminDirectLink,
  AdminFileCard,
} from '../../../shared/types';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import {
  copyText,
  formatCountExact,
  formatDateTime,
} from '../../lib/format';
import { Modal } from '../Modal';
import { ConfirmDialog } from './ConfirmDialog';

interface Props {
  open: boolean;
  file: AdminFileCard | null;
  onClose: () => void;
}

function toLocalInputValue(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function expiryText(expiresAt: number | null): string {
  if (expiresAt === null) return '永久有效';
  const date = formatDateTime(expiresAt);
  return expiresAt <= Date.now() ? `已过期（${date}）` : `有效期至 ${date}`;
}

export function DirectLinkModal({ open, file, onClose }: Props) {
  const toast = useToast();
  const [links, setLinks] = useState<AdminDirectLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expiryChoice, setExpiryChoice] = useState('never');
  const [customExpiry, setCustomExpiry] = useState(() =>
    toLocalInputValue(Date.now() + 60 * 60 * 1000),
  );
  const [deleting, setDeleting] = useState<AdminDirectLink | null>(null);

  useEffect(() => {
    if (!open || !file) return;
    let cancelled = false;
    setLinks([]);
    setLoading(true);
    setError('');
    setBusy(false);
    setExpiryChoice('never');
    setCustomExpiry(toLocalInputValue(Date.now() + 60 * 60 * 1000));
    setDeleting(null);

    api.admin
      .listDirectLinks(file.id)
      .then((result) => {
        if (!cancelled) setLinks(result.links);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, file]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || busy) return;

    let expiresAt: number | null = null;
    if (expiryChoice !== 'never') {
      if (expiryChoice === 'custom') {
        const timestamp = new Date(customExpiry).getTime();
        if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
          setError('请选择晚于当前时间的有效期');
          return;
        }
        expiresAt = timestamp;
      } else {
        const days = expiryChoice === '1d' ? 1 : expiryChoice === '7d' ? 7 : 30;
        expiresAt = Date.now() + days * 24 * 60 * 60 * 1000;
      }
    }

    setBusy(true);
    setError('');
    try {
      const result = await api.admin.createDirectLink(file.id, expiresAt);
      setLinks((current) => [result.link, ...current]);
      toast.success('直链已创建');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async (link: AdminDirectLink) => {
    try {
      await copyText(`${window.location.origin}${link.path}`);
      toast.success('直链已复制');
    } catch {
      toast.error('复制失败，请手动复制');
    }
  };

  if (!file) return null;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="创建直链"
        subtitle={`为「${file.name}」生成无需访问页面即可直接获取文件的链接。`}
        wide
      >
        <div className="modal-form">
          <p className="link-note">
            直链不受所在文件夹的密码或私密设置影响，拿到链接即可直接读取文件内容；
            可随时在这里删除，删除后立即失效。
          </p>

          <form className="link-create-form" onSubmit={handleCreate}>
            <label className="field">
              <span className="field-label">有效期</span>
              <select
                value={expiryChoice}
                onChange={(event) => {
                  setExpiryChoice(event.target.value);
                  if (error) setError('');
                }}
                disabled={busy}
              >
                <option value="never">永久有效</option>
                <option value="1d">1 天</option>
                <option value="7d">7 天</option>
                <option value="30d">30 天</option>
                <option value="custom">自定义时间</option>
              </select>
            </label>
            {expiryChoice === 'custom' ? (
              <label className="field">
                <span className="field-label">到期时间</span>
                <input
                  type="datetime-local"
                  value={customExpiry}
                  onChange={(event) => setCustomExpiry(event.target.value)}
                  disabled={busy}
                />
              </label>
            ) : null}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? (
                <>
                  <Loader2 size={16} className="spin" />
                  创建中…
                </>
              ) : (
                <>
                  <Link2 size={16} />
                  创建直链
                </>
              )}
            </button>
          </form>

          {error ? (
            <div className="form-error" role="alert">
              {error}
            </div>
          ) : null}

          <div className="link-list-head">
            <h3>已有直链</h3>
            <span>{links.length}</span>
          </div>

          {loading ? (
            <div className="link-loading">
              <Loader2 size={16} className="spin" />
              正在加载…
            </div>
          ) : links.length === 0 ? (
            <p className="link-empty">还没有为这个文件创建直链。</p>
          ) : (
            <ul className="link-list">
              {links.map((link) => (
                <li
                  key={link.id}
                  className={`link-item${link.expired ? ' is-expired' : ''}`}
                >
                  <div className="link-item-main">
                    <code
                      className="link-url"
                      title={`${window.location.origin}${link.path}`}
                    >
                      {window.location.origin}
                      {link.path}
                    </code>
                    <span className="link-meta">
                      {expiryText(link.expiresAt)}
                      <span className="meta-dot">·</span>
                      {formatCountExact(link.downloadCount)} 次下载
                      {link.expired ? (
                        <span className="link-expired-tag">已过期</span>
                      ) : null}
                    </span>
                  </div>
                  <div className="link-item-actions">
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      onClick={() => void copyLink(link)}
                      title="复制直链"
                      aria-label="复制直链"
                    >
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm icon-btn-danger"
                      onClick={() => setDeleting(link)}
                      title="删除直链"
                      aria-label="删除直链"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>

      {deleting ? (
        <ConfirmDialog
          open
          danger
          title="删除直链"
          message="删除后该直链会立即失效，且无法恢复。"
          confirmLabel="删除直链"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api.admin.deleteDirectLink(deleting.id);
            setLinks((current) =>
              current.filter((item) => item.id !== deleting.id),
            );
            toast.success('直链已删除');
          }}
        />
      ) : null}
    </>
  );
}
