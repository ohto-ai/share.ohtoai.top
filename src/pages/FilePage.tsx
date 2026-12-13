import {
  Copy,
  Download,
  ExternalLink,
  FileQuestion,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { FileDetail, FilePageResponse } from '../../shared/types';
import { AdminBanner } from '../components/AdminBanner';
import { Breadcrumbs } from '../components/Breadcrumbs';
import { ErrorState } from '../components/ErrorState';
import { FileTypeIcon } from '../components/FileTypeIcon';
import { FolderPageSkeleton } from '../components/Skeletons';
import { TextPreview } from '../components/TextPreview';
import { UnlockCard } from '../components/UnlockCard';
import { useSite } from '../context/SiteContext';
import { useToast } from '../context/ToastContext';
import { ApiError, api, errorMessage, isApiError } from '../lib/api';
import {
  categoryFor,
  copyText,
  formatBytes,
  formatCount,
  formatCountExact,
  formatDateTime,
  humanFileType,
  previewKindFor,
  publicFileUrl,
  toneLabel,
} from '../lib/format';

function Preview({ file }: { file: FileDetail }) {
  const kind = previewKindFor(file.contentType);

  if (kind === 'image') {
    return (
      <div className="preview-stage preview-stage-image">
        <a
          href={file.contentUrl}
          target="_blank"
          rel="noreferrer"
          className="preview-image-link"
          title="在新标签页打开原图"
        >
          <img src={file.contentUrl} alt={file.name} decoding="async" />
        </a>
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <div className="preview-stage preview-stage-dark">
        <video
          controls
          playsInline
          preload="metadata"
          src={file.contentUrl}
        >
          你的浏览器不支持视频播放。
        </video>
      </div>
    );
  }

  if (kind === 'audio') {
    return (
      <div className="preview-stage preview-stage-audio">
        <div className="audio-art">
          <FileTypeIcon
            name={file.name}
            contentType={file.contentType}
            size="lg"
          />
        </div>
        <div className="audio-copy">
          <span className="eyebrow">AUDIO</span>
          <h2>{file.name}</h2>
        </div>
        <audio controls preload="metadata" src={file.contentUrl}>
          你的浏览器不支持音频播放。
        </audio>
      </div>
    );
  }

  if (kind === 'pdf') {
    return (
      <div className="preview-stage preview-stage-pdf">
        <iframe
          src={`${file.contentUrl}#view=FitH`}
          title={`${file.name} 的 PDF 预览`}
        />
      </div>
    );
  }

  if (kind === 'text') {
    return (
      <div className="preview-stage preview-stage-text">
        <TextPreview url={file.contentUrl} />
      </div>
    );
  }

  return (
    <div className="preview-stage preview-stage-empty">
      <FileQuestion size={40} aria-hidden />
      <h2>这个文件暂不支持在线预览</h2>
      <p>可以下载后使用本地应用打开。</p>
      <a href={file.downloadUrl} className="btn btn-primary" download>
        <Download size={16} />
        下载文件
      </a>
    </div>
  );
}

export default function FilePage() {
  const { fileId = '' } = useParams();
  const { settings } = useSite();
  const toast = useToast();

  const [data, setData] = useState<FilePageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await api.getFile(fileId);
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
  }, [fileId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!data) {
      document.title = settings.siteName;
    } else if (data.locked) {
      document.title = `密码保护 · ${data.file.name} · ${settings.siteName}`;
    } else {
      document.title = `${data.name} · ${settings.siteName}`;
    }
  }, [data, settings.siteName]);

  const handleCopy = async (file: FileDetail) => {
    try {
      await copyText(publicFileUrl(file.id));
      toast.success('文件链接已复制');
    } catch {
      toast.error('复制失败，请手动复制地址栏链接');
    }
  };

  if (loading) {
    return <FolderPageSkeleton />;
  }

  if (error) {
    const missing = error.status === 404;
    return (
      <div className="page-container">
        <ErrorState
          title={missing ? '文件不存在' : '无法加载文件'}
          message={
            missing
              ? '链接可能已经失效，或者这个文件目前不对外公开。'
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

  if (!data) return null;

  if (data.locked) {
    return (
      <div className="page-container">
        <div className="locked-page-head">
          <Breadcrumbs items={data.breadcrumbs} current={data.file.name} />
        </div>
        <UnlockCard
          lockedFolder={data.lockedFolder}
          onUnlocked={() => void load()}
        />
      </div>
    );
  }

  const tone = categoryFor(data.name, data.contentType);
  const parentName =
    data.breadcrumbs.length > 0
      ? data.breadcrumbs[data.breadcrumbs.length - 1].name
      : '文件库';
  const parentLink = data.parentId ? `/f/${data.parentId}` : '/';

  return (
    <div className="page-container file-page">
      {data.viewerAdmin ? <AdminBanner /> : null}

      <Breadcrumbs items={data.breadcrumbs} current={data.name} />

      <header className="file-head">
        <FileTypeIcon
          name={data.name}
          contentType={data.contentType}
          size="lg"
        />
        <div className="file-head-copy">
          <span className="eyebrow">
            {toneLabel(tone)} · {humanFileType(data.name, data.contentType)}
          </span>
          <h1>{data.name}</h1>
          <div className="file-meta">
            <span>{formatBytes(data.size)}</span>
            <span className="meta-dot">·</span>
            <span>更新于 {formatDateTime(data.updatedAt)}</span>
            <span className="meta-dot">·</span>
            <span title={`${formatCountExact(data.downloadCount)} 次下载`}>
              {formatCount(data.downloadCount)} 次下载
            </span>
          </div>
        </div>
        <div className="file-head-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void handleCopy(data)}
          >
            <Copy size={15} />
            复制链接
          </button>
          <a
            href={data.downloadUrl}
            className="btn btn-primary"
            download
          >
            <Download size={16} />
            下载
          </a>
        </div>
      </header>

      <div className="file-layout">
        <section className="preview-card" aria-label="文件预览">
          <Preview file={data} />
        </section>

        <aside className="file-aside">
          <section className="aside-card">
            <h2>文件信息</h2>
            <dl className="meta-list">
              <div>
                <dt>类型</dt>
                <dd>{toneLabel(tone)}</dd>
              </div>
              <div>
                <dt>大小</dt>
                <dd>{formatBytes(data.size)}</dd>
              </div>
              <div>
                <dt>更新</dt>
                <dd>{formatDateTime(data.updatedAt)}</dd>
              </div>
              <div>
                <dt>下载</dt>
                <dd>{formatCountExact(data.downloadCount)} 次</dd>
              </div>
              <div>
                <dt>位置</dt>
                <dd>
                  <Link to={parentLink}>{parentName}</Link>
                </dd>
              </div>
            </dl>

            {data.description ? (
              <div className="aside-description">
                <h3>说明</h3>
                <p>{data.description}</p>
              </div>
            ) : null}

            <a
              href={data.downloadUrl}
              className="btn btn-primary btn-block"
              download
            >
              <Download size={16} />
              下载文件
            </a>

            {previewKindFor(data.contentType) === 'image' ||
            previewKindFor(data.contentType) === 'pdf' ? (
              <a
                href={data.contentUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-ghost btn-block"
              >
                <ExternalLink size={15} />
                在新标签页打开
              </a>
            ) : null}
          </section>

          <p className="aside-note">
            可以直接复制当前页面链接分享。若文件所在文件夹设置了密码，访问者需要先解锁。
          </p>
        </aside>
      </div>
    </div>
  );
}