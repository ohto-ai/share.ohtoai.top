import { Loader2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { AdminFileCard } from '../../../shared/types';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import { formatBytes, humanFileType } from '../../lib/format';
import { Modal } from '../Modal';

interface Props {
  open: boolean;
  file: AdminFileCard | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

export function FileEditModal({
  open,
  file,
  onClose,
  onSaved,
}: Props) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !file) return;
    setName(file.name);
    setDescription(file.description ?? '');
    setBusy(false);
    setError('');
  }, [open, file]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || busy) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入文件名');
      return;
    }

    setBusy(true);
    setError('');
    try {
      await api.admin.updateFile(file.id, {
        name: trimmedName,
        description: description.trim() || null,
      });
      toast.success('文件信息已更新');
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
      title="编辑文件"
      subtitle="修改展示名称和说明，不会改变文件内容。"
    >
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="file-edit-summary">
          <span>{humanFileType(name || file?.name || '', file?.contentType ?? '')}</span>
          <span className="meta-dot">·</span>
          <span>{formatBytes(file?.size ?? 0)}</span>
        </div>

        <div className="form-grid">
          <label className="field">
            <span className="field-label">文件名</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              autoFocus
              disabled={busy}
            />
          </label>

          <label className="field">
            <span className="field-label">
              说明 <span className="field-hint">可选</span>
            </span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="显示在文件列表和文件页上的说明"
              disabled={busy}
            />
          </label>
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
            ) : (
              '保存'
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
}