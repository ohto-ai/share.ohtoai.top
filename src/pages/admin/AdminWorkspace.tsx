import {
  ArrowUpRight,
  ExternalLink,
  KeyRound,
  LogOut,
  Menu,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type {
  AdminBrowseResponse,
  AdminChild,
  AdminFileCard,
  AdminFolderCard,
  AdminSession,
  AdminTreeResponse,
} from '../../../shared/types';
import { AdminBrowser } from '../../components/admin/AdminBrowser';
import { AdminFolderTree } from '../../components/admin/AdminFolderTree';
import { ConfirmDialog } from '../../components/admin/ConfirmDialog';
import { DirectLinkModal } from '../../components/admin/DirectLinkModal';
import { FileEditModal } from '../../components/admin/FileEditModal';
import { FolderSettingsModal } from '../../components/admin/FolderSettingsModal';
import { MoveNodeModal } from '../../components/admin/MoveNodeModal';
import { SiteSettingsModal } from '../../components/admin/SiteSettingsModal';
import { UploadKeysModal } from '../../components/admin/UploadKeysModal';
import { UploadQueue } from '../../components/admin/UploadQueue';
import { ThemeToggle } from '../../components/ThemeToggle';
import { LogoMark } from '../../components/LogoMark';
import { useSite } from '../../context/SiteContext';
import { useToast } from '../../context/ToastContext';
import { useUploads } from '../../hooks/useUploads';
import { api, errorMessage, isApiError } from '../../lib/api';
import {
  formatBytes,
  formatCount,
  initials,
} from '../../lib/format';

type FolderModalState =
  | { mode: 'create' }
  | { mode: 'edit'; folder: AdminFolderCard }
  | null;

interface Props {
  session: AdminSession;
}

function AdminAccount({ session }: Props) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const label = session.name || session.email;
  const avatarUrl = session.avatarUrl;

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);

  return (
    <div
      className="admin-account"
      title={`ohtoai SSO · ${session.email}`}
    >
      <span className="admin-account-avatar" aria-hidden>
        {avatarUrl && !avatarFailed ? (
          <img
            src={avatarUrl}
            alt=""
            width={32}
            height={32}
            referrerPolicy="no-referrer"
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          initials(label)
        )}
      </span>
      <span className="admin-account-copy">
        <strong>{label}</strong>
        {session.name ? <small>{session.email}</small> : null}
      </span>
    </div>
  );
}

export default function AdminWorkspace({ session }: Props) {
  const { settings } = useSite();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('folder') || 'root';

  const [tree, setTree] = useState<AdminTreeResponse | null>(null);
  const [browse, setBrowse] = useState<AdminBrowseResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [folderModal, setFolderModal] = useState<FolderModalState>(null);
  const [fileModal, setFileModal] = useState<AdminFileCard | null>(null);
  const [moveTarget, setMoveTarget] = useState<AdminChild | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminChild | null>(null);
  const [directLinkFile, setDirectLinkFile] = useState<AdminFileCard | null>(
    null,
  );
  const [uploadKeysOpen, setUploadKeysOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastFocusRefresh = useRef(0);

  const selectFolder = useCallback(
    (id: string) => {
      setSearchParams(id === 'root' ? {} : { folder: id }, {
        replace: true,
      });
      setSidebarOpen(false);
    },
    [setSearchParams],
  );

  const refreshTree = useCallback(async () => {
    try {
      setTree(await api.admin.tree());
    } catch (caught) {
      toast.error(errorMessage(caught));
    }
  }, [toast]);

  const refreshBrowse = useCallback(
    async (id: string) => {
      setBrowseLoading(true);
      try {
        const next = await api.admin.browse(id);
        setBrowse(next);
      } catch (caught) {
        if (isApiError(caught) && caught.status === 404 && id !== 'root') {
          toast.info('文件夹不存在，已返回全部文件');
          setSearchParams({}, { replace: true });
        } else {
          toast.error(errorMessage(caught));
          setBrowse(null);
        }
      } finally {
        setBrowseLoading(false);
      }
    },
    [setSearchParams, toast],
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshTree(), refreshBrowse(selectedId)]);
  }, [refreshBrowse, refreshTree, selectedId]);

  useEffect(() => {
    void refreshTree();
  }, [refreshTree]);

  useEffect(() => {
    void refreshBrowse(selectedId);
  }, [refreshBrowse, selectedId]);

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusRefresh.current < 3000) return;
      lastFocusRefresh.current = now;
      void refreshAll();
    };

    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [refreshAll]);

  useEffect(() => {
    document.title = `${browse?.folder.name ?? '管理'} · 管理 · ${settings.siteName}`;
  }, [browse, settings.siteName]);

  const handleUploaded = useCallback(
    (folderId: string) => {
      void refreshTree();
      if (folderId === selectedId) {
        void refreshBrowse(selectedId);
      }
    },
    [refreshBrowse, refreshTree, selectedId],
  );

  const uploads = useUploads({ onUploaded: handleUploaded });

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (files.length > 0) {
      uploads.enqueue(files, selectedId);
    }
    event.target.value = '';
  };

  const isFileDrag = (event: DragEvent<HTMLDivElement>) =>
    Array.from(event.dataTransfer.types).includes('Files');

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  useEffect(() => {
    const reset = () => {
      dragDepth.current = 0;
      setDragging(false);
    };
    window.addEventListener('dragend', reset);
    window.addEventListener('drop', reset);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('dragend', reset);
      window.removeEventListener('drop', reset);
      window.removeEventListener('blur', reset);
    };
  }, []);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      uploads.enqueue(files, selectedId);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const result = await api.admin.deleteNode(target.id);
    toast.success(
      target.kind === 'folder'
        ? `已删除文件夹及其中 ${result.deletedFiles} 个文件`
        : `已删除文件「${target.name}」`,
    );
    if (target.kind === 'folder' && selectedId === target.id) {
      selectFolder('root');
    } else {
      await refreshAll();
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api.admin.logout();
      window.location.reload();
    } catch (caught) {
      toast.error(errorMessage(caught));
      setLoggingOut(false);
    }
  };

  const deleteMessage = deleteTarget
    ? deleteTarget.kind === 'folder'
      ? `确定删除文件夹「${deleteTarget.name}」吗？其中的所有子文件夹和文件都会被永久删除，无法恢复。`
      : `确定删除文件「${deleteTarget.name}」吗？文件会从 R2 中永久删除，无法恢复。`
    : '';

  const stats = tree?.stats;

  return (
    <div className="admin-shell">
      {sidebarOpen ? (
        <button
          type="button"
          className="sidebar-scrim"
          onClick={() => setSidebarOpen(false)}
          aria-label="关闭文件夹导航"
        />
      ) : null}

      <aside className={`admin-sidebar${sidebarOpen ? ' is-open' : ''}`}>
        <div className="admin-sidebar-head">
          <Link to="/" className="admin-brand">
            <LogoMark className="brand-mark admin-brand-mark" size={32} />
            <span className="admin-brand-copy">
              <strong>{settings.siteName}</strong>
              <small>管理后台</small>
            </span>
          </Link>
          <button
            type="button"
            className="icon-btn sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="关闭文件夹导航"
          >
            <X size={18} />
          </button>
        </div>

        <div className="admin-sidebar-scroll">
          <div className="sidebar-label">文件库</div>
          <AdminFolderTree
            folders={tree?.folders ?? []}
            selectedId={selectedId}
            onSelect={selectFolder}
          />
        </div>

        <div className="admin-sidebar-foot">
          <div className="sidebar-stats">
            <div>
              <strong>{stats?.folderCount ?? '—'}</strong>
              <span>文件夹</span>
            </div>
            <div>
              <strong>{stats?.fileCount ?? '—'}</strong>
              <span>文件</span>
            </div>
            <div>
              <strong>
                {stats ? formatBytes(stats.totalSize) : '—'}
              </strong>
              <span>总大小</span>
            </div>
            <div>
              <strong>
                {stats ? formatCount(stats.downloadCount) : '—'}
              </strong>
              <span>下载</span>
            </div>
          </div>

          <button
            type="button"
            className="sidebar-action"
            onClick={() => setUploadKeysOpen(true)}
          >
            <KeyRound size={15} />
            上传密钥
          </button>
          <button
            type="button"
            className="sidebar-action"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={15} />
            站点设置
          </button>
          <a
            className="sidebar-action"
            href="/"
            target="_blank"
            rel="noreferrer"
          >
            <ArrowUpRight size={15} />
            查看站点
          </a>
          {session.dev ? (
            <span className="sidebar-dev-note">本地开发模式</span>
          ) : (
            <button
              type="button"
              className="sidebar-action"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
            >
              <LogOut size={15} />
              {loggingOut ? '正在退出…' : '退出登录'}
            </button>
          )}
        </div>
      </aside>

      <div
        className="admin-main"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <header className="admin-topbar">
          <button
            type="button"
            className="icon-btn admin-menu-btn"
            onClick={() => setSidebarOpen(true)}
            aria-label="打开文件夹导航"
          >
            <Menu size={19} />
          </button>
          <span className="admin-topbar-label">管理后台</span>
          <div className="admin-topbar-right">
            <ThemeToggle />
            {session.dev ? (
              <span className="dev-badge">本地开发</span>
            ) : (
              <AdminAccount session={session} />
            )}
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary btn-sm admin-view-site"
            >
              <ExternalLink size={14} />
              查看站点
            </a>
          </div>
        </header>

        <div className="admin-content">
          <AdminBrowser
            data={browse}
            loading={browseLoading}
            onOpenFolder={selectFolder}
            onNewFolder={() => setFolderModal({ mode: 'create' })}
            onUpload={() => fileInputRef.current?.click()}
            onRefresh={() => void refreshAll()}
            onEditFolder={(folder) =>
              setFolderModal({ mode: 'edit', folder })
            }
            onEditFile={(file) => setFileModal(file)}
            onDirectLink={(file) => setDirectLinkFile(file)}
            onMove={(child) => setMoveTarget(child)}
            onDelete={(child) => setDeleteTarget(child)}
          />
        </div>

        {dragging ? (
          <div className="drop-overlay" aria-hidden>
            <span className="drop-icon">
              <Upload size={26} />
            </span>
            <strong>释放以上传文件</strong>
            <span>
              上传到「{browse?.folder.name ?? '当前文件夹'}」
            </span>
          </div>
        ) : null}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={handleFileInput}
        />
      </div>

      <UploadQueue
        items={uploads.items}
        activeCount={uploads.activeCount}
        onCancel={uploads.cancel}
        onRetry={uploads.retry}
        onClearFinished={uploads.clearFinished}
      />

      {folderModal ? (
        <FolderSettingsModal
          open
          mode={folderModal.mode}
          parentId={selectedId}
          folder={
            folderModal.mode === 'edit' ? folderModal.folder : undefined
          }
          onClose={() => setFolderModal(null)}
          onSaved={refreshAll}
        />
      ) : null}

      {fileModal ? (
        <FileEditModal
          open
          file={fileModal}
          onClose={() => setFileModal(null)}
          onSaved={refreshAll}
        />
      ) : null}

      {settingsOpen ? (
        <SiteSettingsModal
          open
          onClose={() => setSettingsOpen(false)}
          onSaved={() => undefined}
        />
      ) : null}

      {uploadKeysOpen ? (
        <UploadKeysModal
          open
          folders={tree?.folders ?? []}
          onClose={() => setUploadKeysOpen(false)}
        />
      ) : null}

      {directLinkFile ? (
        <DirectLinkModal
          open
          file={directLinkFile}
          onClose={() => setDirectLinkFile(null)}
        />
      ) : null}

      {moveTarget ? (
        <MoveNodeModal
          open
          node={moveTarget}
          folders={tree?.folders ?? []}
          onClose={() => setMoveTarget(null)}
          onSaved={refreshAll}
        />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          open
          danger
          title={deleteTarget.kind === 'folder' ? '删除文件夹' : '删除文件'}
          message={deleteMessage}
          confirmLabel="永久删除"
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleDelete}
        />
      ) : null}
    </div>
  );
}