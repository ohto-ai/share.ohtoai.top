import { Loader2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useSite } from '../../context/SiteContext';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import { Modal } from '../Modal';

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

export function SiteSettingsModal({ open, onClose, onSaved }: Props) {
  const { settings, reload } = useSite();
  const toast = useToast();
  const [siteName, setSiteName] = useState(settings.siteName);
  const [siteDescription, setSiteDescription] = useState(
    settings.siteDescription,
  );
  const [footerText, setFooterText] = useState(settings.footerText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSiteName(settings.siteName);
    setSiteDescription(settings.siteDescription);
    setFooterText(settings.footerText);
    setBusy(false);
    setError('');
  }, [open, settings]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!siteName.trim()) {
      setError('站点名称不能为空');
      return;
    }

    setBusy(true);
    setError('');
    try {
      await api.admin.updateSettings({
        siteName: siteName.trim(),
        siteDescription: siteDescription.trim(),
        footerText: footerText.trim(),
      });
      await reload();
      toast.success('站点设置已更新');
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
      title="站点设置"
      subtitle="这些文字会显示在公共首页、页脚和浏览器标题中。"
    >
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">站点名称</span>
            <input
              value={siteName}
              onChange={(event) => setSiteName(event.target.value)}
              maxLength={60}
              autoFocus
              disabled={busy}
            />
          </label>

          <label className="field">
            <span className="field-label">站点描述</span>
            <textarea
              value={siteDescription}
              onChange={(event) => setSiteDescription(event.target.value)}
              rows={3}
              maxLength={240}
              disabled={busy}
            />
          </label>

          <label className="field">
            <span className="field-label">
              页脚附加文字 <span className="field-hint">可选</span>
            </span>
            <input
              value={footerText}
              onChange={(event) => setFooterText(event.target.value)}
              maxLength={160}
              placeholder="例如：一个私人的资料归档"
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
              '保存设置'
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
}