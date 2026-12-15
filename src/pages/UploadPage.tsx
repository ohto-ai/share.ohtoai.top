import {
  AlertCircle,
  Check,
  FileUp,
  FolderPlus,
  Loader2,
  RotateCcw,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { Link, useLocation } from 'react-router-dom';
import type {
  PublicUploadKeyInfo,
  PublicUploadedFile,
  UploadKeyFolderInfo,
} from '../../shared/types';
import { ErrorState } from '../components/ErrorState';
import { useSite } from '../context/SiteContext';
import { useToast } from '../context/ToastContext';
import {
  ApiError,
  api,
  errorMessage,
  isApiError,
} from '../lib/api';
import {
  formatBytes,
  formatDateTime,
} from '../lib/format';
import {
  isUploadCancelled,
  uploadKeyFile,
} from '../lib/upload';

type UploadStatus = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';

interface UploadItem {
  id: string;
  file: File;
  parentId: string;
  status: UploadStatus;
  progress: number;
  error?: string;
  result?: PublicUploadedFile;
}

function extensionOfName(name: string): string {
  const index = name.lastIndexOf('.');
  if (index <= 0 || index === name.length - 1) return '';
  return name.slice(index + 1).toLowerCase();
}

function statusLabel(item: UploadItem): string {
  switch (item.status) {
    case 'queued':
      return '等待上传';
    case 'uploading':
      return `上传中 ${Math.round(item.progress * 100)}%`;
    case 'done':
      return item.result
        ? `上传成功 · 已保存为「${item.result.name}」`
        : '上传成功';
    case 'error':
      return '上传失败';
    case 'cancelled':
      return '已取消';
    default:
      return '';
  }
}

export default function UploadPage() {
  const { settings } = useSite();
  const toast = useToast();
  const location = useLocation();
  const key = useMemo(
    () => new URLSearchParams(location.search).get('key')?.trim() ?? '',
    [location.search],
  );

  const [info, setInfo] = useState<PublicUploadKeyInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [folders, setFolders] = useState<UploadKeyFolderInfo[]>([]);
  const [currentParentId, setCurrentParentId] = useState('root');
  const [folderName, setFolderName] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState('');
  const [items, setItems] = useState<UploadItem[]>([]);
  const [selectionError, setSelectionError] = useState('');

  const initializedRef = useRef(false);
  const processingRef = useRef(false);
  const controllersRef = useRef(new Map<string, AbortController>());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadInfo = useCallback(
    async (initial = false) => {
      if (!key) {
        setLoading(false);
        return;
      }
      if (initial) setLoading(true);
      try {
        const next = await api.upload.info(key);
        setInfo(next);
        setLoadError(null);
        if (!initializedRef.current) {
          initializedRef.current = true;
          setCurrentParentId(next.targetFolder.id ?? 'root');
        }
      } catch (caught) {
        const error = isApiError(caught)
          ? caught
          : new ApiError(500, errorMessage(caught));
        if (!initializedRef.current) {
          setLoadError(error);
        } else {
          toast.error(errorMessage(caught));
        }
      } finally {
        if (initial) setLoading(false);
      }
    },
    [key, toast],
  );

  useEffect(() => {
    for (const controller of controllersRef.current.values()) {
      controller.abort();
    }
    controllersRef.current.clear();
    initializedRef.current = false;
    processingRef.current = false;
    setItems([]);
    setFolders([]);
    setCurrentParentId('root');
    setInfo(null);
    setLoadError(null);
    setSelectionError('');
    void loadInfo(true);
  }, [loadInfo]);

  useEffect(() => {
    document.title = info
      ? `上传文件 · ${info.name} · ${settings.siteName}`
      : `上传文件 · ${settings.siteName}`;
  }, [info, settings.siteName]);

  const rootFolderId = info
    ? info.targetFolder.id ?? 'root'
    : 'root';

  const folderPath = useCallback(
    (id: string): string => {
      if (!info) return '';
      if (id === rootFolderId) return info.targetFolder.name;
      const map = new Map(folders.map((folder) => [folder.id, folder]));
      const names: string[] = [];
      let current = map.get(id);
      let guard = 0;
      while (current && guard < 100) {
        names.unshift(current.name);
        const parent = current.parentId ?? rootFolderId;
        if (parent === rootFolderId) break;
        current = map.get(parent);
        guard += 1;
      }
      return [info.targetFolder.name, ...names].join(' / ');
    },
    [folders, info, rootFolderId],
  );

  const folderOptions = useMemo(() => {
    if (!info) return [];
    const options = folders
      .map((folder) => ({ id: folder.id, label: folderPath(folder.id) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
    return [
      { id: rootFolderId, label: info.targetFolder.name },
      ...options,
    ];
  }, [folderPath, folders, info, rootFolderId]);

  const handleCreateFolder = async (event: FormEvent) => {
    event.preventDefault();
    if (!info || folderBusy) return;
    const trimmed = folderName.trim();
    if (!trimmed) {
      setFolderError('请输入子文件夹名称');
      return;
    }
    setFolderBusy(true);
    setFolderError('');
    try {
      const result = await api.upload.createFolder(key, {
        parentId: currentParentId,
        name: trimmed,
      });
      setFolders((current) => [...current, result.folder]);
      setCurrentParentId(result.folder.id);
      setFolderName('');
      toast.success(`已创建子文件夹「${result.folder.name}」`);
    } catch (caught) {
      setFolderError(errorMessage(caught));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleFiles = (files: File[]) => {
    if (!info || files.length === 0) return;
    setSelectionError('');

    if (info.mode === 'single') {
      if (info.completed) return;
      if (
        items.some(
          (item) =>
            item.status === 'uploading' || item.status === 'queued',
        )
      ) {
        return;
      }
      const file = files[0];
      if (info.size !== null && file.size !== info.size) {
        setSelectionError(
          `文件大小必须为 ${formatBytes(info.size)}（${info.size} 字节），当前文件为 ${formatBytes(file.size)}`,
        );
        return;
      }
      setItems([
        {
          id: crypto.randomUUID(),
          file,
          parentId: rootFolderId,
          status: 'queued',
          progress: 0,
        },
      ]);
      return;
    }

    const activeItems = items.filter(
      (item) => item.status === 'queued' || item.status === 'uploading',
    );
    if (info.allowedExtensions) {
      const invalid = files.filter((file) => {
        const extension = extensionOfName(file.name);
        return !extension || !info.allowedExtensions?.includes(extension);
      });
      if (invalid.length > 0) {
        setSelectionError(
          `不允许上传该类型的文件：${invalid
            .map((file) => file.name)
            .join('、')}（允许：${info.allowedExtensions.join('、')}）`,
        );
        return;
      }
    }

    const remainingFiles =
      info.maxFiles !== null
        ? info.maxFiles - info.usedFiles - activeItems.length
        : Infinity;
    if (files.length > remainingFiles) {
      setSelectionError(
        remainingFiles <= 0
          ? '上传数量已达上限'
          : `最多还能上传 ${remainingFiles} 个文件`,
      );
      return;
    }

    const activeBytes = activeItems.reduce(
      (sum, item) => sum + item.file.size,
      0,
    );
    const remainingBytes =
      info.maxTotalSize !== null
        ? info.maxTotalSize - info.usedBytes - activeBytes
        : Infinity;
    const selectedBytes = files.reduce(
      (sum, file) => sum + file.size,
      0,
    );
    if (selectedBytes > remainingBytes) {
      setSelectionError(
        remainingBytes <= 0
          ? '已达到总大小上限'
          : `超出剩余总大小（剩余 ${formatBytes(Math.max(0, remainingBytes))}）`,
      );
      return;
    }

    const next: UploadItem[] = files.map((file) => ({
      id: crypto.randomUUID(),
      file,
      parentId: currentParentId,
      status: 'queued',
      progress: 0,
    }));
    setItems((current) => [...current, ...next]);
  };

  const handlePickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (info?.mode === 'single') {
      handleFiles(files.slice(0, 1));
    } else {
      handleFiles(files);
    }
  };

  const cancelItem = (id: string) => {
    setItems((current) =>
      current.map((item) =>
        item.id === id &&
        (item.status === 'queued' || item.status === 'uploading')
          ? { ...item, status: 'cancelled' }
          : item,
      ),
    );
    controllersRef.current.get(id)?.abort();
  };

  const retryItem = (id: string) => {
    setSelectionError('');
    setItems((current) =>
      current.map((item) =>
        item.id === id &&
        (item.status === 'error' || item.status === 'cancelled')
          ? { ...item, status: 'queued', progress: 0, error: undefined }
          : item,
      ),
    );
  };

  useEffect(() => {
    if (processingRef.current || !key) return;
    const next = items.find((item) => item.status === 'queued');
    if (!next) return;

    processingRef.current = true;
    const controller = new AbortController();
    controllersRef.current.set(next.id, controller);

    setItems((current) =>
      current.map((item) =>
        item.id === next.id
          ? { ...item, status: 'uploading', progress: 0, error: undefined }
          : item,
      ),
    );

    void uploadKeyFile(key, next.file, next.parentId, {
      signal: controller.signal,
      onProgress: (fraction) => {
        setItems((current) =>
          current.map((item) =>
            item.id === next.id && item.status === 'uploading'
              ? { ...item, progress: fraction }
              : item,
          ),
        );
      },
    })
      .then(async (uploaded) => {
        setItems((current) =>
          current.map((item) =>
            item.id === next.id
              ? { ...item, status: 'done', progress: 1, result: uploaded }
              : item,
          ),
        );
        toast.success(`「${uploaded.name}」上传成功`);
        await loadInfo(false);
      })
      .catch((caught: unknown) => {
        const cancelled =
          controller.signal.aborted || isUploadCancelled(caught);
        setItems((current) =>
          current.map((item) =>
            item.id === next.id
              ? {
                  ...item,
                  status: cancelled ? 'cancelled' : 'error',
                  error: cancelled ? undefined : errorMessage(caught),
                }
              : item,
          ),
        );
      })
      .finally(() => {
        controllersRef.current.delete(next.id);
        processingRef.current = false;
        setItems((current) => [...current]);
      });
  }, [items, key, loadInfo, toast]);

  if (!key) {
    return (
      <div className="page-container">
        <ErrorState
          title="缺少上传密钥"
          message="请使用管理员提供的完整上传链接访问本页面。"
          action={
            <Link to="/" className="btn btn-secondary">
              返回文件库
            </Link>
          }
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="page-container upload-page">
        <div className="upload-card upload-loading-card">
          <Loader2 size={20} className="spin" />
          <p>正在读取上传密钥…</p>
        </div>
      </div>
    );
  }

  if (loadError || !info) {
    const expired = loadError?.status === 410;
    const invalid = loadError?.status === 404;
    return (
      <div className="page-container">
        <ErrorState
          title={
            expired
              ? '上传密钥已过期'
              : invalid
                ? '上传密钥无效'
                : '无法加载上传密钥'
          }
          message={
            expired
              ? '这个上传链接已超过有效期，请联系管理员重新生成。'
              : invalid
                ? '上传密钥不存在或已被删除，请确认链接是否完整。'
                : loadError?.message ?? '请稍后重试。'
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

  const singleBusy = items.some(
    (item) => item.status === 'uploading' || item.status === 'queued',
  );
  const multiExhausted =
    info.mode === 'multi' &&
    ((info.maxFiles !== null && info.usedFiles >= info.maxFiles) ||
      (info.maxTotalSize !== null &&
        info.usedBytes >= info.maxTotalSize));
  const hasHash = Boolean(info.md5 || info.sha1 || info.sha256);

  return (
    <div className="page-container upload-page">
      <header className="upload-page-head">
        <span className="eyebrow">FILE UPLOAD</span>
        <h1>{info.name}</h1>
        <p>
          上传到「{info.targetFolder.path}」
        </p>
      </header>

      <section className="upload-card">
        <div className="upload-meta-grid">
          <div>
            <span>上传类型</span>
            <strong>{info.mode === 'single' ? '单文件' : '多文件'}</strong>
          </div>
          <div>
            <span>目标目录</span>
            <strong title={info.targetFolder.path}>
              {info.targetFolder.path}
            </strong>
          </div>
          <div>
            <span>有效期至</span>
            <strong>{formatDateTime(info.expiresAt)}</strong>
          </div>
          {info.mode === 'multi' ? (
            <div>
              <span>已使用配额</span>
              <strong>
                {info.usedFiles}
                {info.maxFiles !== null ? ` / ${info.maxFiles}` : ''} 个文件
                <span className="meta-dot">·</span>
                {formatBytes(info.usedBytes)}
                {info.maxTotalSize !== null
                  ? ` / ${formatBytes(info.maxTotalSize)}`
                  : ''}
              </strong>
            </div>
          ) : null}
        </div>

        {info.mode === 'single' ? (
          <>
            <div className="upload-section">
              <h2>上传要求</h2>
              <dl className="upload-req-list">
                <div>
                  <dt>目标文件名</dt>
                  <dd>{info.fileName ?? '由上传的文件名决定'}</dd>
                </div>
                <div>
                  <dt>文件大小</dt>
                  <dd>
                    {info.size !== null
                      ? `${formatBytes(info.size)}（${info.size} 字节）`
                      : '不限'}
                  </dd>
                </div>
                {info.md5 ? (
                  <div>
                    <dt>MD5</dt>
                    <dd>
                      <code>{info.md5}</code>
                    </dd>
                  </div>
                ) : null}
                {info.sha1 ? (
                  <div>
                    <dt>SHA1</dt>
                    <dd>
                      <code>{info.sha1}</code>
                    </dd>
                  </div>
                ) : null}
                {info.sha256 ? (
                  <div>
                    <dt>SHA256</dt>
                    <dd>
                      <code>{info.sha256}</code>
                    </dd>
                  </div>
                ) : null}
                {info.size === null && !hasHash ? (
                  <div>
                    <dt>校验</dt>
                    <dd>未指定大小和哈希限制</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            {info.completed ? (
              <div className="upload-banner upload-banner-done" role="status">
                <Check size={17} />
                该上传密钥已完成，文件已上传成功。
              </div>
            ) : (
              <div className="upload-section upload-action">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={singleBusy}
                >
                  {singleBusy ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      正在上传…
                    </>
                  ) : (
                    <>
                      <FileUp size={16} />
                      选择文件并上传
                    </>
                  )}
                </button>
                <p className="field-help">
                  选择文件后会立即上传；如需校验哈希，上传完成后由服务器验证，不匹配会拒绝保存。
                </p>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="upload-section">
              <h2>上传限制</h2>
              <dl className="upload-req-list">
                <div>
                  <dt>文件数量</dt>
                  <dd>
                    {info.maxFiles !== null
                      ? `最多 ${info.maxFiles} 个文件`
                      : '不限'}
                  </dd>
                </div>
                <div>
                  <dt>总大小</dt>
                  <dd>
                    {info.maxTotalSize !== null
                      ? `${formatBytes(info.maxTotalSize)}（已用 ${formatBytes(info.usedBytes)}）`
                      : '不限'}
                  </dd>
                </div>
                <div>
                  <dt>允许的后缀</dt>
                  <dd>
                    {info.allowedExtensions
                      ? info.allowedExtensions.join('、')
                      : '不限'}
                  </dd>
                </div>
                <div>
                  <dt>子文件夹</dt>
                  <dd>
                    {info.allowSubfolders ? '允许创建' : '不允许创建'}
                  </dd>
                </div>
              </dl>
            </div>

            {info.allowSubfolders ? (
              <div className="upload-section upload-folder-section">
                <h2>上传位置</h2>
                <label className="field">
                  <span className="field-label">当前目标文件夹</span>
                  <select
                    value={currentParentId}
                    onChange={(event) =>
                      setCurrentParentId(event.target.value)
                    }
                    disabled={folderBusy}
                  >
                    {folderOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <form
                  className="upload-folder-form"
                  onSubmit={handleCreateFolder}
                >
                  <input
                    value={folderName}
                    onChange={(event) => {
                      setFolderName(event.target.value);
                      if (folderError) setFolderError('');
                    }}
                    placeholder="新建子文件夹名称"
                    maxLength={120}
                    disabled={folderBusy}
                    aria-label="新建子文件夹名称"
                  />
                  <button
                    type="submit"
                    className="btn btn-secondary"
                    disabled={folderBusy || !folderName.trim()}
                  >
                    {folderBusy ? (
                      <Loader2 size={15} className="spin" />
                    ) : (
                      <FolderPlus size={15} />
                    )}
                    新建子文件夹
                  </button>
                </form>
                {folderError ? (
                  <div className="form-error" role="alert">
                    {folderError}
                  </div>
                ) : null}
                <p className="field-help">
                  新建后会自动切换到这个文件夹；也可以在上方选择已创建的文件夹。
                </p>
              </div>
            ) : null}

            {multiExhausted ? (
              <div className="upload-banner upload-banner-warn" role="status">
                <AlertCircle size={17} />
                上传配额已用完，无法继续上传。
              </div>
            ) : (
              <div className="upload-section upload-action">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FileUp size={16} />
                  选择文件上传
                </button>
                <p className="field-help">
                  可以一次选择多个文件，上传队列会逐个上传到「
                  {folderPath(currentParentId)}」。
                </p>
              </div>
            )}
          </>
        )}

        <input
          ref={fileInputRef}
          type="file"
          hidden
          multiple={info.mode === 'multi'}
          accept={
            info.mode === 'multi' && info.allowedExtensions
              ? info.allowedExtensions
                  .map((extension) => `.${extension}`)
                  .join(',')
              : undefined
          }
          onChange={handlePickFiles}
        />

        {selectionError ? (
          <div className="form-error upload-selection-error" role="alert">
            {selectionError}
          </div>
        ) : null}

        {items.length > 0 ? (
          <div className="upload-section upload-queue-section">
            <div className="upload-section-head">
              <h2>上传队列</h2>
              <span>{items.length} 项</span>
            </div>
            <ul className="upload-page-list">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`upload-item status-${item.status}`}
                >
                  <span className="upload-item-state" aria-hidden>
                    {item.status === 'done' ? (
                      <Check size={14} />
                    ) : item.status === 'error' ? (
                      <AlertCircle size={14} />
                    ) : item.status === 'uploading' ||
                      item.status === 'queued' ? (
                      <Loader2
                        size={14}
                        className={
                          item.status === 'uploading'
                            ? 'spin'
                            : undefined
                        }
                      />
                    ) : (
                      <X size={14} />
                    )}
                  </span>
                  <div className="upload-item-main">
                    <div className="upload-item-top">
                      <span
                        className="upload-item-name"
                        title={item.file.name}
                      >
                        {item.file.name}
                      </span>
                      <span className="upload-item-size">
                        {formatBytes(item.file.size)}
                      </span>
                    </div>
                    <div className="upload-progress-track" aria-hidden>
                      <span
                        className="upload-progress-bar"
                        style={{
                          width: `${Math.round(item.progress * 100)}%`,
                        }}
                      />
                    </div>
                    <div className="upload-item-bottom">
                      <span className="upload-item-status">
                        {statusLabel(item)}
                        {item.error ? `：${item.error}` : ''}
                      </span>
                      {item.status === 'uploading' ||
                      item.status === 'queued' ? (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => cancelItem(item.id)}
                        >
                          取消
                        </button>
                      ) : item.status === 'error' ||
                        item.status === 'cancelled' ? (
                        <button
                          type="button"
                          className="text-button text-button-icon"
                          onClick={() => retryItem(item.id)}
                        >
                          <RotateCcw size={12} />
                          重试
                        </button>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="upload-card-foot">
          <UploadCloud size={15} aria-hidden />
          <span>
            文件上传成功后由管理员统一管理；上传密钥到期后会自动失效。
          </span>
        </div>
      </section>
    </div>
  );
}
