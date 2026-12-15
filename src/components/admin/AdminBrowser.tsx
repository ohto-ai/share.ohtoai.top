import {
  Copy,
  Download,
  ExternalLink,
  Folder,
  FolderPlus,
  Link2,
  MoveRight,
  Pencil,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AdminBrowseResponse,
  AdminChild,
  AdminFileCard,
  AdminFolderCard,
} from '../../../shared/types';
import { useToast } from '../../context/ToastContext';
import {
  adminDownloadUrl,
  copyText,
  formatBytes,
  formatCount,
  formatCountExact,
  formatDate,
  publicFileUrl,
  publicFolderUrl,
} from '../../lib/format';
import { Breadcrumbs } from '../Breadcrumbs';
import { FileTypeIcon } from '../FileTypeIcon';
import { AdminContentSkeleton } from '../Skeletons';
import { VisibilityBadge } from './VisibilityBadge';

interface Props {
  data: AdminBrowseResponse | null;
  loading: boolean;
  onOpenFolder: (id: string) => void;
  onNewFolder: () => void;
  onUpload: () => void;
  onRefresh: () => void;
  onEditFolder: (folder: AdminFolderCard) => void;
  onEditFile: (file: AdminFileCard) => void;
  onDirectLink: (file: AdminFileCard) => void;
  onMove: (child: AdminChild) => void;
  onDelete: (child: AdminChild) => void;
}

export function AdminBrowser({
  data,
  loading,
  onOpenFolder,
  onNewFolder,
  onUpload,
  onRefresh,
  onEditFolder,
  onEditFile,
  onDirectLink,
  onMove,
  onDelete,
}: Props) {
  const toast = useToast();

  const copyLink = async (child: AdminChild) => {
    const url =
      child.kind === 'folder'
        ? publicFolderUrl(child.id)
        : publicFileUrl(child.id);
    try {
      await copyText(url);
      toast.success('公开链接已复制');
    } catch {
      toast.error('复制失败');
    }
  };

  if (!data) {
    return loading ? (
      <AdminContentSkeleton />
    ) : (
      <div className="admin-empty">
        <h2>无法加载文件夹</h2>
        <p>请刷新后重试。</p>
        <button type="button" className="btn btn-secondary" onClick={onRefresh}>
          <RefreshCw size={15} />
          刷新
        </button>
      </div>
    );
  }

  const folders = data.children.filter(
    (child): child is AdminFolderCard => child.kind === 'folder',
  );
  const files = data.children.filter(
    (child): child is AdminFileCard => child.kind === 'file',
  );
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const isRoot = data.folder.id === 'root';

  return (
    <div className={`admin-browser${loading ? ' is-refreshing' : ''}`}>
      {!isRoot ? (
        <Breadcrumbs
          items={data.breadcrumbs}
          rootTo="/admin"
          rootLabel="全部文件"
          linkFor={(id) => `/admin?folder=${id}`}
        />
      ) : null}

      <header className="admin-page-head">
        <div>
          <span className="eyebrow">LIBRARY</span>
          <h1>{data.folder.name}</h1>
          <p className="admin-page-meta">
            {folders.length} 个文件夹
            <span className="meta-dot">·</span>
            {files.length} 个文件
            {totalBytes > 0 ? (
              <>
                <span className="meta-dot">·</span>
                {formatBytes(totalBytes)}
              </>
            ) : null}
          </p>
        </div>
        <div className="admin-toolbar">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRefresh}
            title="刷新"
          >
            <RefreshCw size={15} className={loading ? 'spin' : undefined} />
            刷新
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onNewFolder}
          >
            <FolderPlus size={16} />
            新建文件夹
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onUpload}
          >
            <Upload size={16} />
            上传文件
          </button>
        </div>
      </header>

      {data.children.length === 0 ? (
        <div className="admin-empty">
          <span className="admin-empty-icon" aria-hidden>
            <Upload size={24} />
          </span>
          <h3>这里还没有文件</h3>
          <p>把文件拖到这个页面，或点击右上角的上传按钮。</p>
          <div className="admin-empty-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={onUpload}
            >
              <Upload size={16} />
              上传文件
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onNewFolder}
            >
              <FolderPlus size={16} />
              新建文件夹
            </button>
          </div>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>名称</th>
                <th className="col-visibility">可见性</th>
                <th className="col-size">大小</th>
                <th
                  className="col-downloads"
                  title="只统计访客下载，管理员下载不计入"
                >
                  下载量
                </th>
                <th className="col-date">更新时间</th>
                <th className="col-actions">
                  <span className="sr-only">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {folders.map((folder) => (
                <tr key={folder.id}>
                  <td>
                    <button
                      type="button"
                      className="name-cell"
                      onClick={() => onOpenFolder(folder.id)}
                      title={folder.name}
                    >
                      <span className="row-folder-icon" aria-hidden>
                        <Folder size={17} />
                      </span>
                      <span className="name-copy">
                        <span className="name-text">{folder.name}</span>
                        {folder.description ? (
                          <span className="name-sub">
                            {folder.description}
                          </span>
                        ) : (
                          <span className="name-sub">
                            {folder.childCount} 个项目
                          </span>
                        )}
                      </span>
                    </button>
                  </td>
                  <td className="col-visibility">
                    <VisibilityBadge visibility={folder.visibility} />
                  </td>
                  <td className="col-size">—</td>
                  <td className="col-downloads">—</td>
                  <td className="col-date">{formatDate(folder.updatedAt)}</td>
                  <td className="col-actions">
                    <div className="row-actions">
                      <a
                        className="icon-btn icon-btn-sm"
                        href={`/f/${folder.id}`}
                        target="_blank"
                        rel="noreferrer"
                        title="打开公开页面"
                        aria-label={`打开 ${folder.name} 的公开页面`}
                      >
                        <ExternalLink size={14} />
                      </a>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => copyLink(folder)}
                        title="复制公开链接"
                        aria-label={`复制 ${folder.name} 的链接`}
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => onEditFolder(folder)}
                        title="文件夹设置"
                        aria-label={`设置 ${folder.name}`}
                      >
                        <Settings size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => onMove(folder)}
                        title="移动到文件夹"
                        aria-label={`移动 ${folder.name}`}
                      >
                        <MoveRight size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm icon-btn-danger"
                        onClick={() => onDelete(folder)}
                        title="删除文件夹"
                        aria-label={`删除 ${folder.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {files.map((file) => (
                <tr key={file.id}>
                  <td>
                    <a
                      className="name-cell"
                      href={`/v/${file.id}`}
                      target="_blank"
                      rel="noreferrer"
                      title={file.name}
                    >
                      <FileTypeIcon
                        name={file.name}
                        contentType={file.contentType}
                        size="sm"
                      />
                      <span className="name-copy">
                        <span className="name-text">{file.name}</span>
                        {file.description ? (
                          <span className="name-sub">{file.description}</span>
                        ) : null}
                      </span>
                    </a>
                  </td>
                  <td className="col-visibility">
                    <VisibilityBadge visibility="inherit" />
                  </td>
                  <td className="col-size">{formatBytes(file.size)}</td>
                  <td
                    className="col-downloads"
                    title={`${formatCountExact(file.downloadCount)} 次下载`}
                  >
                    {formatCount(file.downloadCount)}
                  </td>
                  <td className="col-date">{formatDate(file.updatedAt)}</td>
                  <td className="col-actions">
                    <div className="row-actions">
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => copyLink(file)}
                        title="复制公开链接"
                        aria-label={`复制 ${file.name} 的链接`}
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => onDirectLink(file)}
                        title="创建直链"
                        aria-label={`为 ${file.name} 创建直链`}
                      >
                        <Link2 size={14} />
                      </button>
                      <a
                        className="icon-btn icon-btn-sm"
                        href={adminDownloadUrl(file.id)}
                        title="下载文件（不计入下载量）"
                        aria-label={`下载 ${file.name}`}
                        download
                        onClick={() => {
                          window.setTimeout(onRefresh, 2000);
                        }}
                      >
                        <Download size={14} />
                      </a>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => onEditFile(file)}
                        title="编辑文件信息"
                        aria-label={`编辑 ${file.name}`}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => onMove(file)}
                        title="移动到文件夹"
                        aria-label={`移动 ${file.name}`}
                      >
                        <MoveRight size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm icon-btn-danger"
                        onClick={() => onDelete(file)}
                        title="删除文件"
                        aria-label={`删除 ${file.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="admin-tip">
        提示：文件夹的可见性会影响其中所有内容；把文件拖到页面中即可上传到当前文件夹。管理员自己的下载不计入下载量。
      </p>
    </div>
  );
}