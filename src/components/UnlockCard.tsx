import {
  Eye,
  EyeOff,
  Folder,
  Loader2,
  LockKeyhole,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { LockedFolderRef } from '../../shared/types';
import { useToast } from '../context/ToastContext';
import { api, errorMessage, isApiError } from '../lib/api';

interface Props {
  lockedFolder: LockedFolderRef;
  onUnlocked: () => void;
}

export function UnlockCard({ lockedFolder, onUnlocked }: Props) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password.trim() || busy) return;

    setBusy(true);
    setError('');
    try {
      await api.unlockFolder(lockedFolder.id, password);
      toast.success('文件夹已解锁');
      onUnlocked();
    } catch (caught) {
      if (isApiError(caught) && caught.status === 429 && caught.data?.retryAfter) {
        setError(`${errorMessage(caught)}（约 ${caught.data.retryAfter} 秒）`);
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="unlock-wrap">
      <div className="unlock-card">
        <div className="unlock-emblem" aria-hidden>
          <span className="unlock-ring unlock-ring-outer" />
          <span className="unlock-ring unlock-ring-inner" />
          <span className="unlock-folder">
            <Folder size={28} />
          </span>
          <span className="unlock-badge">
            <LockKeyhole size={14} />
          </span>
        </div>

        <div className="unlock-copy">
          <span className="eyebrow">PROTECTED FOLDER</span>
          <h1>{lockedFolder.name}</h1>
          {lockedFolder.description ? (
            <p>{lockedFolder.description}</p>
          ) : (
            <p>这个文件夹需要访问密码。</p>
          )}
        </div>

        <form className="unlock-form" onSubmit={handleSubmit}>
          <label className="field-label" htmlFor="unlock-password">
            访问密码
          </label>
          <div className="password-field">
            <span className="password-field-icon" aria-hidden>
              <LockKeyhole size={16} />
            </span>
            <input
              id="unlock-password"
              type={visible ? 'text' : 'password'}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (error) setError('');
              }}
              placeholder="输入文件夹密码"
              autoComplete="current-password"
              autoFocus
              disabled={busy}
            />
            <button
              type="button"
              className="password-eye"
              onClick={() => setVisible((current) => !current)}
              aria-label={visible ? '隐藏密码' : '显示密码'}
              tabIndex={-1}
            >
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>

          {error ? (
            <div className="form-error" role="alert">
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            className="btn btn-primary btn-block"
            disabled={busy || !password.trim()}
          >
            {busy ? (
              <>
                <Loader2 size={16} className="spin" />
                正在验证…
              </>
            ) : (
              '解锁文件夹'
            )}
          </button>
        </form>

        <p className="unlock-note">
          解锁后 12 小时内访问该文件夹无需重复输入。密码由文件夹管理员设置。
        </p>
      </div>
    </div>
  );
}