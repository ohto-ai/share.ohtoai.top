import { Eye, EyeOff, Loader2, LockKeyhole, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  AdminFolder,
  UpdateFolderInput,
  Visibility,
} from '../../../shared/types';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import { Modal } from '../Modal';
import { VisibilityBadge } from './VisibilityBadge';

const VISIBILITY_OPTIONS: {
  value: Visibility;
  description: string;
}[] = [
  {
    value: 'inherit',
    description: '跟随上级文件夹的可见性，默认使用这一项。',
  },
  {
    value: 'public',
    description: '任何人都可以访问，但仍受上级文件夹限制。',
  },
  {
    value: 'password',
    description: '访客能看到文件夹名称，但需要输入密码才能进入。',
  },
  {
    value: 'private',
    description: '不会出现在公开列表里，仅管理员可访问。',
  },
];

interface Props {
  open: boolean;
  mode: 'create' | 'edit';
  parentId?: string;
  folder?: AdminFolder;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

export function FolderSettingsModal({
  open,
  mode,
  parentId = 'root',
  folder,
  onClose,
  onSaved,
}: Props) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('inherit');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState('');
  const aiRequest = useRef(0);

  useEffect(() => {
    if (!open) return;
    aiRequest.current += 1;
    setName(folder?.name ?? '');
    setDescription(folder?.description ?? '');
    setVisibility(folder?.visibility ?? 'inherit');
    setPassword('');
    setShowPassword(false);
    setBusy(false);
    setAiBusy(false);
    setError('');
  }, [open, folder]);

  const generateDescription = async () => {
    if (mode !== 'edit' || !folder || busy || aiBusy) return;
    const seq = ++aiRequest.current;
    setAiBusy(true);
    try {
      const result = await api.admin.aiDescribeNode(folder.id);
      if (seq !== aiRequest.current) return;
      setDescription(result.description);
      toast.success('已生成描述，点击「保存设置」后生效');
    } catch (caught) {
      if (seq === aiRequest.current) toast.error(errorMessage(caught));
    } finally {
      if (seq === aiRequest.current) setAiBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入文件夹名称');
      return;
    }
    if (visibility === 'password') {
      if (mode === 'create' && !password.trim()) {
        setError('密码可见的文件夹需要设置访问密码');
        return;
      }
      if (mode === 'edit' && !folder?.hasPassword && !password.trim()) {
        setError('请设置一个访问密码');
        return;
      }
    }

    setBusy(true);
    setError('');
    try {
      if (mode === 'create') {
        await api.admin.createFolder({
          parentId,
          name: trimmedName,
          description: description.trim() || undefined,
          visibility,
          password: visibility === 'password' ? password : undefined,
        });
        toast.success('文件夹已创建');
      } else if (folder) {
        const payload: UpdateFolderInput = {
          name: trimmedName,
          description: description.trim() || null,
          visibility,
        };
        if (visibility === 'password' && password.trim()) {
          payload.password = password;
        }
        await api.admin.updateFolder(folder.id, payload);
        toast.success('文件夹设置已保存');
      }
      await onSaved();
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? '新建文件夹' : '文件夹设置'}
      subtitle={
        mode === 'create'
          ? '创建后可以继续上传文件或调整可见性。'
          : '可见性设置会作用于这个文件夹及其全部子项。'
      }
      wide
    >
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">名称</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：设计素材"
              maxLength={120}
              autoFocus
              disabled={busy}
            />
          </label>

          <div className="field">
            <span className="field-label field-label-row">
              <label htmlFor="folder-description">
                描述 <span className="field-hint">可选</span>
              </label>
              {mode === 'edit' ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm field-ai-btn"
                  onClick={generateDescription}
                  disabled={busy || aiBusy}
                  title="让 Workers AI 根据文件夹里的子项名称生成一句描述"
                >
                  {aiBusy ? (
                    <>
                      <Loader2 size={13} className="spin" />
                      生成中…
                    </>
                  ) : (
                    <>
                      <Sparkles size={13} />
                      AI 生成
                    </>
                  )}
                </button>
              ) : null}
            </span>
            <textarea
              id="folder-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="给访客看的简短说明"
              rows={3}
              maxLength={2000}
              disabled={busy}
            />
          </div>

          <fieldset className="field visibility-fieldset" disabled={busy}>
            <legend className="field-label">可见性</legend>
            <div className="visibility-options">
              {VISIBILITY_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className={`visibility-option${
                    visibility === option.value ? ' is-selected' : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="visibility"
                    value={option.value}
                    checked={visibility === option.value}
                    onChange={() => setVisibility(option.value)}
                  />
                  <span className="visibility-option-head">
                    <VisibilityBadge visibility={option.value} />
                  </span>
                  <span className="visibility-option-desc">
                    {option.description}
                  </span>
                </label>
              ))}
            </div>
            <p className="field-help visibility-help">
              上级的私密或密码限制始终有效，子文件夹不能通过设为「公开」绕过。
            </p>
          </fieldset>

          {visibility === 'password' ? (
            <div className="field password-setting">
              <span className="field-label">
                访问密码
                {mode === 'edit' && folder?.hasPassword ? (
                  <span className="field-hint">已设置，留空保持不变</span>
                ) : null}
              </span>
              <div className="password-field">
                <span className="password-field-icon" aria-hidden>
                  <LockKeyhole size={16} />
                </span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={
                    mode === 'edit' && folder?.hasPassword
                      ? '输入新密码可替换旧密码'
                      : '至少 4 个字符'
                  }
                  autoComplete="new-password"
                  disabled={busy}
                />
                <button
                  type="button"
                  className="password-eye"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <p className="field-help">
                访客解锁后 12 小时内可继续访问该文件夹。
              </p>
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="form-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? (
              <>
                <Loader2 size={16} className="spin" />
                保存中…
              </>
            ) : mode === 'create' ? (
              '创建文件夹'
            ) : (
              '保存设置'
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
}