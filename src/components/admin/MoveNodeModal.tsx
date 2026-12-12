import { Loader2, MoveRight } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { AdminChild, AdminFolder } from '../../../shared/types';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import { Modal } from '../Modal';

interface FolderOption {
  id: string;
  label: string;
}

interface Props {
  open: boolean;
  node: AdminChild | null;
  folders: AdminFolder[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

export function MoveNodeModal({
  open,
  node,
  folders,
  onClose,
  onSaved,
}: Props) {
  const toast = useToast();
  const [targetId, setTargetId] = useState('root');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const currentParentId = node?.parentId ?? 'root';

  const { options, pathOf } = useMemo(() => {
    const folderMap = new Map(
      folders.map((folder) => [folder.id, folder]),
    );

    const buildPath = (id: string | null): string => {
      if (!id) return '全部文件';
      const names: string[] = [];
      let current = folderMap.get(id);
      let guard = 0;
      while (current && guard < 100) {
        names.unshift(current.name);
        current = current.parentId
          ? folderMap.get(current.parentId)
          : undefined;
        guard += 1;
      }
      return names.length > 0
        ? `全部文件 / ${names.join(' / ')}`
        : '全部文件';
    };

    const forbidden = new Set<string>();
    if (node?.kind === 'folder') {
      forbidden.add(node.id);
      let changed = true;
      while (changed) {
        changed = false;
        for (const folder of folders) {
          if (
            folder.parentId &&
            forbidden.has(folder.parentId) &&
            !forbidden.has(folder.id)
          ) {
            forbidden.add(folder.id);
            changed = true;
          }
        }
      }
    }

    const folderOptions: FolderOption[] = folders
      .filter((folder) => !forbidden.has(folder.id))
      .map((folder) => ({
        id: folder.id,
        label: buildPath(folder.id),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));

    return {
      options: [{ id: 'root', label: '全部文件' }, ...folderOptions],
      pathOf: buildPath,
    };
  }, [folders, node]);

  useEffect(() => {
    if (!open || !node) return;
    setTargetId(node.parentId ?? 'root');
    setBusy(false);
    setError('');
  }, [open, node]);

  if (!node) return null;

  const currentPath = pathOf(node.parentId);
  const targetPath =
    targetId === 'root' ? '全部文件' : pathOf(targetId);
  const sameTarget = targetId === currentParentId;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || sameTarget) return;

    setBusy(true);
    setError('');
    try {
      const result = await api.admin.moveNode(node.id, targetId);
      toast.success(
        result.node.name !== node.name
          ? `已移动并重命名为「${result.node.name}」`
          : `已移动到「${targetPath}」`,
      );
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
      title="移动到文件夹"
      subtitle={`移动「${node.name}」`}
    >
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="move-summary">
          <div className="move-summary-row">
            <span className="move-summary-label">当前位置</span>
            <span className="move-summary-value">{currentPath}</span>
          </div>
          <div className="move-summary-row">
            <span className="move-summary-label">移动到</span>
            <span className="move-summary-value">{targetPath}</span>
          </div>
        </div>

        <label className="field">
          <span className="field-label">目标文件夹</span>
          <select
            value={targetId}
            onChange={(event) => {
              setTargetId(event.target.value);
              if (error) setError('');
            }}
            disabled={busy}
          >
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <p className="field-help move-help">
          公开链接不会改变，移动文件夹也不需要复制文件。
          目标位置有同名项目时会自动加序号。
          {node.kind === 'folder'
            ? ' 文件夹不能移动到自身或它的子文件夹。'
            : ''}
        </p>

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
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || sameTarget}
          >
            {busy ? (
              <>
                <Loader2 size={16} className="spin" />
                移动中…
              </>
            ) : (
              <>
                <MoveRight size={16} />
                移动到这里
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
}