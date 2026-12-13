import { Search, X } from 'lucide-react';
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Link, useParams } from 'react-router-dom';
import type {
  FileCard,
  FolderCard as FolderCardType,
  FolderPageResponse,
} from '../../shared/types';
import { AdminBanner } from '../components/AdminBanner';
import { Breadcrumbs } from '../components/Breadcrumbs';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { FileRow } from '../components/FileRow';
import { FolderCard } from '../components/FolderCard';
import { FolderPageSkeleton } from '../components/Skeletons';
import { UnlockCard } from '../components/UnlockCard';
import { useSite } from '../context/SiteContext';
import { ApiError, api, errorMessage, isApiError } from '../lib/api';
import {
  formatBytes,
  formatCount,
  formatCountExact,
} from '../lib/format';

export default function FolderPage() {
  const { folderId: rawFolderId } = useParams();
  const folderId = rawFolderId ?? 'root';
  const isRoot = folderId === 'root';
  const { settings } = useSite();

  const [data, setData] = useState<FolderPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await api.browseFolder(folderId);
      setData(next);
    } catch (caught) {
      setData(null);
      setError(
        isApiError(caught)
          ? caught
          : new ApiError(500, errorMessage(caught)),
      );
    } finally {
      setLoading(false);
    }
  }, [folderId]);

  useEffect(() => {
    setQuery('');
    void load();
  }, [load]);

  useEffect(() => {
    if (!data) {
      document.title = settings.siteName;
      return;
    }
    if (data.locked) {
      document.title = `密码保护 · ${data.lockedFolder.name} · ${settings.siteName}`;
      return;
    }
    document.title = isRoot
      ? settings.siteName
      : `${data.folder.name} · ${settings.siteName}`;
  }, [data, isRoot, settings.siteName]);

  const view = useMemo(() => {
    const all = data && !data.locked ? data.children : [];
    const filtered = deferredQuery
      ? all.filter((item) =>
          `${item.name} ${item.description ?? ''}`
            .toLowerCase()
            .includes(deferredQuery),
        )
      : all;

    const folders = filtered.filter(
      (item): item is FolderCardType => item.kind === 'folder',
    );
    const files = filtered.filter(
      (item): item is FileCard => item.kind === 'file',
    );
    const totalFolders = all.filter((item) => item.kind === 'folder').length;
    const totalFiles = all.filter((item) => item.kind === 'file').length;
    const totalBytes = all.reduce(
      (sum, item) => (item.kind === 'file' ? sum + item.size : sum),
      0,
    );
    const totalDownloads = all.reduce(
      (sum, item) =>
        item.kind === 'file' ? sum + item.downloadCount : sum,
      0,
    );

    return {
      allCount: all.length,
      folders,
      files,
      totalFolders,
      totalFiles,
      totalBytes,
      totalDownloads,
    };
  }, [data, deferredQuery]);

  if (loading) {
    return <FolderPageSkeleton />;
  }

  if (error) {
    const isMissing = error.status === 404;
    return (
      <div className="page-container">
        <ErrorState
          title={isMissing ? '文件夹不存在' : '无法加载文件夹'}
          message={
            isMissing
              ? '链接可能已经失效，或者这个文件夹目前不对外公开。'
              : errorMessage(error)
          }
          action={
            <Link to="/" className="btn btn-secondary">
              返回文件库
            </Link>
          }
        />
      </div>
    );
  }

  if (!data) {
    return null;
  }

  if (data.locked) {
    return (
      <div className="page-container">
        <div className="locked-page-head">
          <Breadcrumbs
            items={data.breadcrumbs}
            current={data.lockedFolder.name}
          />
        </div>
        <UnlockCard
          lockedFolder={data.lockedFolder}
          onUnlocked={() => void load()}
        />
      </div>
    );
  }

  const hasChildren = data.children.length > 0;
  const hasMatches = view.folders.length + view.files.length > 0;

  return (
    <div className="page-container">
      {data.viewerAdmin ? <AdminBanner /> : null}

      {isRoot ? (
        <header className="hero">
          <div className="hero-eyebrow">
            <span className="eyebrow-dot" />
            个人文件库
          </div>
          <h1 className="hero-title">{settings.siteName}</h1>
          <p className="hero-description">{settings.siteDescription}</p>
          {hasChildren ? (
            <div className="hero-stats">
              <span>{view.totalFolders} 个文件夹</span>
              <span className="meta-dot">·</span>
              <span>{view.totalFiles} 个文件</span>
              {view.totalBytes > 0 ? (
                <>
                  <span className="meta-dot">·</span>
                  <span>{formatBytes(view.totalBytes)}</span>
                </>
              ) : null}
              {view.totalFiles > 0 ? (
                <>
                  <span className="meta-dot">·</span>
                  <span
                    title={`${formatCountExact(view.totalDownloads)} 次下载`}
                  >
                    {formatCount(view.totalDownloads)} 次下载
                  </span>
                </>
              ) : null}
            </div>
          ) : null}
        </header>
      ) : (
        <header className="page-head">
          <Breadcrumbs
            items={data.breadcrumbs}
            current={data.folder.name}
          />
          <h1 className="page-title">{data.folder.name}</h1>
          {data.folder.description ? (
            <p className="page-description">{data.folder.description}</p>
          ) : null}
          <div className="page-stats">
            <span>{view.totalFolders} 个文件夹</span>
            <span className="meta-dot">·</span>
            <span>{view.totalFiles} 个文件</span>
            {view.totalBytes > 0 ? (
              <>
                <span className="meta-dot">·</span>
                <span>{formatBytes(view.totalBytes)}</span>
              </>
            ) : null}
            {view.totalFiles > 0 ? (
              <>
                <span className="meta-dot">·</span>
                <span
                  title={`${formatCountExact(view.totalDownloads)} 次下载`}
                >
                  {formatCount(view.totalDownloads)} 次下载
                </span>
              </>
            ) : null}
          </div>
        </header>
      )}

      {!hasChildren ? (
        <EmptyState
          title={isRoot ? '文件库还是空的' : '这个文件夹还是空的'}
          description={
            isRoot
              ? '管理员还没有发布任何文件。'
              : '这里暂时没有可以浏览的内容。'
          }
          action={
            data.viewerAdmin && isRoot ? (
              <Link to="/admin" className="btn btn-secondary">
                前往管理后台上传
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="browse-toolbar">
            <div className="browse-stats">
              {deferredQuery
                ? `${view.folders.length + view.files.length} 个匹配项`
                : '文件夹优先 · 按名称排序'}
            </div>
            <div className="search-box">
              <Search size={16} className="search-icon" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="在当前文件夹中搜索"
                aria-label="在当前文件夹中搜索"
              />
              {query ? (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setQuery('')}
                  aria-label="清除搜索"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          </div>

          {!hasMatches ? (
            <EmptyState
              title="没有匹配的内容"
              description={`没有找到与「${query.trim()}」相关的文件夹或文件。`}
              action={
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setQuery('')}
                >
                  清除搜索
                </button>
              }
            />
          ) : (
            <>
              {view.folders.length > 0 ? (
                <section className="content-section" aria-labelledby="folders-heading">
                  <div className="section-heading">
                    <h2 id="folders-heading">文件夹</h2>
                    <span>{view.folders.length}</span>
                  </div>
                  <div className="folder-grid">
                    {view.folders.map((folder) => (
                      <FolderCard key={folder.id} folder={folder} />
                    ))}
                  </div>
                </section>
              ) : null}

              {view.files.length > 0 ? (
                <section className="content-section" aria-labelledby="files-heading">
                  <div className="section-heading">
                    <h2 id="files-heading">文件</h2>
                    <span>{view.files.length}</span>
                  </div>
                  <div className="file-list">
                    {view.files.map((file) => (
                      <FileRow key={file.id} file={file} />
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}