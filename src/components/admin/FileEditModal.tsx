import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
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
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState('');
  const aiRequest = useRef(0);

  useEffect(() => {
    if (!open || !file) return;
    aiRequest.current += 1;
    setName(file.name);
    setDescription(file.description ?? '');
    setBusy(false);
    setAiBusy(false);
    setError('');
  }, [open, file]);

  const generateDescription = async () => {
    if (!file || busy || aiBusy) return;
    const seq = ++aiRequest.current;
    setAiBusy(true);
    try {
      const result = await api.admin.aiDescribeNode(file.id);
      if (seq !== aiRequest.current) return;
      setDescription(result.description);
      toast.success('已生成说明，点击「保存」后生效');
    } catch (caught) {
      if (seq === aiRequest.current) toast.error(errorMessage(caught));
    } finally {
      if (seq === aiRequest.current) setAiBusy(false);
    }
  };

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

          <div className="field">
            <span className="field-label field-label-row">
              <label htmlFor="file-description">
                说明 <span className="field-hint">可选</span>
              </label>
              <button
                type="button"
                className="btn btn-secondary btn-sm field-ai-btn"
                onClick={generateDescription}
                disabled={busy || aiBusy}
                title="让 Workers AI 根据文本内容生成一句说明"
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
            </span>
            <textarea
              id="file-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="显示在文件列表和文件页上的说明"
              disabled={busy}
            />
          </div>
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