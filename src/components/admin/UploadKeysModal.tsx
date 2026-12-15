import {
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import type {
  AdminFolder,
  AdminUploadKey,
  CreateUploadKeyInput,
  CreateUploadKeyResponse,
  UploadKeyMode,
} from '../../../shared/types';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import {
  copyText,
  formatBytes,
  formatDateTime,
} from '../../lib/format';
import { Modal } from '../Modal';
import { ConfirmDialog } from './ConfirmDialog';

interface Props {
  open: boolean;
  folders: AdminFolder[];
  onClose: () => void;
}

type ExpiryPreset = '1h' | '1d' | '7d' | '30d' | 'custom';
type SizeUnit = 'MB' | 'GB';

function toLocalInputValue(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseExtensionList(text: string): string[] | null {
  const parts = text
    .split(/[\s,，;；]+/)
    .map((part) => part.trim().replace(/^\./, '').toLowerCase())
    .filter(Boolean);
  const unique = Array.from(new Set(parts));
  return unique.length > 0 ? unique : null;
}

function statusOf(key: AdminUploadKey): {
  label: string;
  tone: 'active' | 'expired' | 'used';
} {
  if (key.expired) return { label: '已过期', tone: 'expired' };
  if (key.completed) return { label: '已完成', tone: 'used' };
  if (key.exhausted) return { label: '已用尽', tone: 'used' };
  return { label: '有效', tone: 'active' };
}

export function UploadKeysModal({ open, folders, onClose }: Props) {
  const toast = useToast();
  const [keys, setKeys] = useState<AdminUploadKey[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [listError, setListError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [created, setCreated] = useState<CreateUploadKeyResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUploadKey | null>(null);

  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('root');
  const [mode, setMode] = useState<UploadKeyMode>('single');
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>('1d');
  const [customExpiry, setCustomExpiry] = useState(() =>
    toLocalInputValue(Date.now() + 24 * 60 * 60 * 1000),
  );
  const [fileName, setFileName] = useState('');
  const [sizeBytes, setSizeBytes] = useState('');
  const [md5, setMd5] = useState('');
  const [sha1, setSha1] = useState('');
  const [sha256, setSha256] = useState('');
  const [maxFiles, setMaxFiles] = useState('10');
  const [maxTotalSize, setMaxTotalSize] = useState('1');
  const [maxTotalSizeUnit, setMaxTotalSizeUnit] = useState<SizeUnit>('GB');
  const [allowedExtensions, setAllowedExtensions] = useState('');
  const [allowSubfolders, setAllowSubfolders] = useState(false);

  const resetForm = useCallback(() => {
    setName('');
    setParentId('root');
    setMode('single');
    setExpiryPreset('1d');
    setCustomExpiry(toLocalInputValue(Date.now() + 24 * 60 * 60 * 1000));
    setFileName('');
    setSizeBytes('');
    setMd5('');
    setSha1('');
    setSha256('');
    setMaxFiles('10');
    setMaxTotalSize('1');
    setMaxTotalSizeUnit('GB');
    setAllowedExtensions('');
    setAllowSubfolders(false);
    setCreateError('');
  }, []);

  const loadKeys = useCallback(async () => {
    setLoadingKeys(true);
    setListError('');
    try {
      const result = await api.admin.listUploadKeys();
      setKeys(result.keys);
    } catch (caught) {
      setListError(errorMessage(caught));
    } finally {
      setLoadingKeys(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    resetForm();
    setShowForm(false);
    setCreated(null);
    setDeleteTarget(null);
    void loadKeys();
  }, [open, loadKeys, resetForm]);

  const folderOptions = useMemo(() => {
    const folderMap = new Map(folders.map((folder) => [folder.id, folder]));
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
    const options = folders
      .map((folder) => ({ id: folder.id, label: buildPath(folder.id) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
    return [{ id: 'root', label: '全部文件' }, ...options];
  }, [folders]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setCreateError('请输入密钥名称');
      return;
    }

    let expiresAt: number | null;
    if (expiryPreset === 'custom') {
      const timestamp = new Date(customExpiry).getTime();
      if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
        setCreateError('请选择晚于当前时间的有效期');
        return;
      }
      expiresAt = timestamp;
    } else {
      const durations: Record<Exclude<ExpiryPreset, 'custom'>, number> = {
        '1h': 60 * 60 * 1000,
        '1d': 24 * 60 * 60 * 1000,
        '7d': 7 * 24 * 60 * 60 * 1000,
        '30d': 30 * 24 * 60 * 60 * 1000,
      };
      expiresAt = Date.now() + durations[expiryPreset];
    }

    const input: CreateUploadKeyInput = {
      name: trimmedName,
      parentId,
      mode,
      expiresAt,
    };

    if (mode === 'single') {
      if (sizeBytes.trim() !== '') {
        const size = Number(sizeBytes);
        if (!Number.isSafeInteger(size) || size < 0) {
          setCreateError('文件大小必须是大于等于 0 的整数（单位字节）');
          return;
        }
        input.size = size;
      }
      input.fileName = fileName.trim() || null;
      input.md5 = md5.trim() || null;
      input.sha1 = sha1.trim() || null;
      input.sha256 = sha256.trim() || null;
    } else {
      if (maxFiles.trim() !== '') {
        const count = Number(maxFiles);
        if (!Number.isSafeInteger(count) || count < 1 || count > 1000) {
          setCreateError('最大文件数需为 1 到 1000 之间的整数');
          return;
        }
        input.maxFiles = count;
      } else {
        input.maxFiles = null;
      }
      if (maxTotalSize.trim() !== '') {
        const value = Number(maxTotalSize);
        if (!Number.isFinite(value) || value <= 0) {
          setCreateError('总大小上限必须大于 0');
          return;
        }
        const factor =
          maxTotalSizeUnit === 'GB'
            ? 1024 * 1024 * 1024
            : 1024 * 1024;
        const bytes = Math.floor(value * factor);
        if (!Number.isSafeInteger(bytes) || bytes < 1) {
          setCreateError('总大小上限不合法');
          return;
        }
        input.maxTotalSize = bytes;
      } else {
        input.maxTotalSize = null;
      }
      input.allowedExtensions = parseExtensionList(allowedExtensions);
      input.allowSubfolders = allowSubfolders;
    }

    setCreating(true);
    setCreateError('');
    try {
      const result = await api.admin.createUploadKey(input);
      setCreated(result);
      setShowForm(false);
      resetForm();
      toast.success('上传密钥已创建');
      await loadKeys();
    } catch (caught) {
      setCreateError(errorMessage(caught));
    } finally {
      setCreating(false);
    }
  };

  const copyValue = async (value: string, label: string) => {
    try {
      await copyText(value);
      toast.success(`${label}已复制`);
    } catch {
      toast.error('复制失败，请手动复制');
    }
  };

  const toggleForm = () => {
    if (!showForm) {
      setCreated(null);
      setCreateError('');
    }
    setShowForm((current) => !current);
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="上传密钥"
        subtitle="生成带有效期的密钥，把上传链接发给对方即可直接向指定目录上传文件。"
        wide
      >
        <div className="modal-form">
          <div className="ukey-toolbar">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={toggleForm}
              disabled={creating}
            >
              <Plus size={15} />
              {showForm ? '收起表单' : '新建上传密钥'}
            </button>
          </div>

          {created ? (
            <div className="ukey-created" role="status">
              <div className="ukey-created-head">
                <strong>上传密钥已创建</strong>
                <span>密钥只显示一次，请立即复制并妥善发送</span>
              </div>
              <div className="ukey-created-row">
                <span className="ukey-created-label">上传链接</span>
                <div className="ukey-copy-row">
                  <code
                    title={`${window.location.origin}${created.path}`}
                  >
                    {window.location.origin}
                    {created.path}
                  </code>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      void copyValue(
                        `${window.location.origin}${created.path}`,
                        '上传链接',
                      )
                    }
                  >
                    <Copy size={14} />
                    复制链接
                  </button>
                </div>
              </div>
              <div className="ukey-created-row">
                <span className="ukey-created-label">密钥</span>
                <div className="ukey-copy-row">
                  <code>{created.secret}</code>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void copyValue(created.secret, '密钥')}
                  >
                    <Copy size={14} />
                    复制密钥
                  </button>
                </div>
              </div>
              <button
                type="button"
                className="text-button ukey-created-dismiss"
                onClick={() => setCreated(null)}
              >
                我已保存，关闭提示
              </button>
            </div>
          ) : null}

          {showForm ? (
            <form className="ukey-form" onSubmit={handleCreate}>
              <div className="ukey-form-grid">
                <label className="field">
                  <span className="field-label">密钥名称</span>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="例如：给张三传素材"
                    maxLength={80}
                    autoFocus
                    disabled={creating}
                  />
                </label>

                <label className="field">
                  <span className="field-label">目标目录</span>
                  <select
                    value={parentId}
                    onChange={(event) => setParentId(event.target.value)}
                    disabled={creating}
                  >
                    {folderOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <fieldset className="field ukey-mode-fieldset" disabled={creating}>
                  <legend className="field-label">上传类型</legend>
                  <div className="mode-options">
                    <label
                      className={`mode-option${mode === 'single' ? ' is-selected' : ''}`}
                    >
                      <input
                        type="radio"
                        name="upload-key-mode"
                        value="single"
                        checked={mode === 'single'}
                        onChange={() => setMode('single')}
                      />
                      <strong>单文件</strong>
                      <span>只允许上传一个文件，可预先指定文件名、大小和哈希</span>
                    </label>
                    <label
                      className={`mode-option${mode === 'multi' ? ' is-selected' : ''}`}
                    >
                      <input
                        type="radio"
                        name="upload-key-mode"
                        value="multi"
                        checked={mode === 'multi'}
                        onChange={() => setMode('multi')}
                      />
                      <strong>多文件</strong>
                      <span>可上传多个文件，可限制数量、总大小、后缀和子文件夹</span>
                    </label>
                  </div>
                </fieldset>

                <div className="field ukey-expiry-field">
                  <span className="field-label">有效期</span>
                  <div className="ukey-expiry-controls">
                    <select
                      value={expiryPreset}
                      onChange={(event) =>
                        setExpiryPreset(event.target.value as ExpiryPreset)
                      }
                      disabled={creating}
                      aria-label="有效期"
                    >
                      <option value="1h">1 小时</option>
                      <option value="1d">1 天</option>
                      <option value="7d">7 天</option>
                      <option value="30d">30 天</option>
                      <option value="custom">自定义时间</option>
                    </select>
                    {expiryPreset === 'custom' ? (
                      <input
                        type="datetime-local"
                        value={customExpiry}
                        onChange={(event) => setCustomExpiry(event.target.value)}
                        disabled={creating}
                        aria-label="自定义到期时间"
                      />
                    ) : null}
                  </div>
                </div>
              </div>

              {mode === 'single' ? (
                <div className="ukey-section">
                  <div className="ukey-section-head">
                    <h3>单文件约束</h3>
                    <span>全部可选，留空表示不限制</span>
                  </div>
                  <div className="ukey-form-grid">
                    <label className="field">
                      <span className="field-label">
                        目标文件名 <span className="field-hint">可选</span>
                      </span>
                      <input
                        value={fileName}
                        onChange={(event) => setFileName(event.target.value)}
                        placeholder="留空则由上传者决定"
                        maxLength={120}
                        disabled={creating}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">
                        文件大小 <span className="field-hint">可选，单位字节</span>
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={sizeBytes}
                        onChange={(event) => setSizeBytes(event.target.value)}
                        placeholder="留空表示不限制"
                        disabled={creating}
                      />
                    </label>
                    <label className="field ukey-full">
                      <span className="field-label">
                        MD5 <span className="field-hint">可选，32 位十六进制</span>
                      </span>
                      <input
                        value={md5}
                        onChange={(event) => setMd5(event.target.value)}
                        placeholder="上传后校验，不匹配会被拒绝"
                        spellCheck={false}
                        autoComplete="off"
                        disabled={creating}
                      />
                    </label>
                    <label className="field ukey-full">
                      <span className="field-label">
                        SHA1 <span className="field-hint">可选，40 位十六进制</span>
                      </span>
                      <input
                        value={sha1}
                        onChange={(event) => setSha1(event.target.value)}
                        placeholder="上传后校验，不匹配会被拒绝"
                        spellCheck={false}
                        autoComplete="off"
                        disabled={creating}
                      />
                    </label>
                    <label className="field ukey-full">
                      <span className="field-label">
                        SHA256{' '}
                        <span className="field-hint">可选，64 位十六进制</span>
                      </span>
                      <input
                        value={sha256}
                        onChange={(event) => setSha256(event.target.value)}
                        placeholder="上传后校验，不匹配会被拒绝"
                        spellCheck={false}
                        autoComplete="off"
                        disabled={creating}
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="ukey-section">
                  <div className="ukey-section-head">
                    <h3>多文件限制</h3>
                    <span>留空表示不限制</span>
                  </div>
                  <div className="ukey-form-grid">
                    <label className="field">
                      <span className="field-label">最多文件数</span>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        step={1}
                        value={maxFiles}
                        onChange={(event) => setMaxFiles(event.target.value)}
                        placeholder="留空表示不限制"
                        disabled={creating}
                      />
                    </label>
                    <div className="field">
                      <span className="field-label">总大小上限</span>
                      <div className="ukey-size-limit">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={maxTotalSize}
                          onChange={(event) =>
                            setMaxTotalSize(event.target.value)
                          }
                          placeholder="留空表示不限制"
                          disabled={creating}
                          aria-label="总大小上限"
                        />
                        <select
                          value={maxTotalSizeUnit}
                          onChange={(event) =>
                            setMaxTotalSizeUnit(
                              event.target.value as SizeUnit,
                            )
                          }
                          disabled={creating}
                          aria-label="总大小单位"
                        >
                          <option value="MB">MB</option>
                          <option value="GB">GB</option>
                        </select>
                      </div>
                    </div>
                    <label className="field ukey-full">
                      <span className="field-label">
                        允许的后缀{' '}
                        <span className="field-hint">可选，逗号或空格分隔</span>
                      </span>
                      <input
                        value={allowedExtensions}
                        onChange={(event) =>
                          setAllowedExtensions(event.target.value)
                        }
                        placeholder="例如：jpg, png, pdf；留空表示不限"
                        spellCheck={false}
                        autoComplete="off"
                        disabled={creating}
                      />
                    </label>
                    <label className="checkbox-field ukey-full">
                      <input
                        type="checkbox"
                        checked={allowSubfolders}
                        onChange={(event) =>
                          setAllowSubfolders(event.target.checked)
                        }
                        disabled={creating}
                      />
                      <span>
                        <strong>允许创建子文件夹</strong>
                        <small>
                          开启后，上传者可以在目标目录下新建子文件夹并把文件上传进去。
                        </small>
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {createError ? (
                <div className="form-error" role="alert">
                  {createError}
                </div>
              ) : null}

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowForm(false)}
                  disabled={creating}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={creating}
                >
                  {creating ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      创建中…
                    </>
                  ) : (
                    <>
                      <KeyRound size={16} />
                      创建上传密钥
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : null}

          <div className="ukey-list-head">
            <h3>已创建的上传密钥</h3>
            <span>{keys.length}</span>
          </div>

          {listError ? (
            <div className="form-error" role="alert">
              {listError}
            </div>
          ) : null}

          {loadingKeys ? (
            <div className="link-loading">
              <Loader2 size={16} className="spin" />
              正在加载…
            </div>
          ) : keys.length === 0 ? (
            <p className="link-empty">还没有创建上传密钥。</p>
          ) : (
            <ul className="ukey-list">
              {keys.map((key) => {
                const status = statusOf(key);
                return (
                  <li
                    className={`ukey-item${status.tone !== 'active' ? ` is-${status.tone}` : ''}`}
                    key={key.id}
                  >
                    <div className="ukey-item-head">
                      <div className="ukey-title">
                        <strong>{key.name}</strong>
                        <span className={`ukey-badge ukey-mode-${key.mode}`}>
                          {key.mode === 'single' ? '单文件' : '多文件'}
                        </span>
                        <span
                          className={`ukey-badge ukey-status-${status.tone}`}
                        >
                          {status.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm icon-btn-danger"
                        onClick={() => setDeleteTarget(key)}
                        title="删除上传密钥"
                        aria-label={`删除上传密钥 ${key.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="ukey-meta">
                      <span>目标目录：{key.targetPath}</span>
                      <span>
                        {key.expired
                          ? `已过期（${formatDateTime(key.expiresAt)}）`
                          : `有效期至 ${formatDateTime(key.expiresAt)}`}
                      </span>
                      {key.mode === 'single' ? (
                        <span>
                          状态：
                          {key.usedFiles > 0 ? '已完成上传' : '尚未使用'}
                        </span>
                      ) : (
                        <>
                          <span>
                            已上传 {key.usedFiles}
                            {key.maxFiles !== null
                              ? ` / ${key.maxFiles}`
                              : ''}{' '}
                            个文件 · {formatBytes(key.usedBytes)}
                            {key.maxTotalSize !== null
                              ? ` / ${formatBytes(key.maxTotalSize)}`
                              : ''}
                          </span>
                          <span>
                            允许后缀：
                            {key.allowedExtensions
                              ? key.allowedExtensions.join('、')
                              : '不限'}
                          </span>
                          <span>
                            子文件夹：
                            {key.allowSubfolders
                              ? '允许创建'
                              : '不允许'}
                          </span>
                        </>
                      )}
                    </div>
                    {key.mode === 'single' ? (
                      <div className="ukey-constraints">
                        {key.fileName ? (
                          <span>文件名：{key.fileName}</span>
                        ) : null}
                        {key.size !== null ? (
                          <span>
                            大小：{formatBytes(key.size)}（{key.size} 字节）
                          </span>
                        ) : null}
                        {key.md5 ? (
                          <span className="ukey-hash">MD5：{key.md5}</span>
                        ) : null}
                        {key.sha1 ? (
                          <span className="ukey-hash">SHA1：{key.sha1}</span>
                        ) : null}
                        {key.sha256 ? (
                          <span className="ukey-hash">
                            SHA256：{key.sha256}
                          </span>
                        ) : null}
                        {!key.fileName &&
                        key.size === null &&
                        !key.md5 &&
                        !key.sha1 &&
                        !key.sha256 ? (
                          <span>未指定文件约束</span>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Modal>

      {deleteTarget ? (
        <ConfirmDialog
          open
          danger
          title="删除上传密钥"
          message={`确定删除上传密钥「${deleteTarget.name}」吗？删除后上传链接立即失效，已上传的文件和已创建的子文件夹会保留。`}
          confirmLabel="删除密钥"
          onClose={() => setDeleteTarget(null)}
          onConfirm={async () => {
            await api.admin.deleteUploadKey(deleteTarget.id);
            setKeys((current) =>
              current.filter((item) => item.id !== deleteTarget.id),
            );
            toast.success('上传密钥已删除');
          }}
        />
      ) : null}
    </>
  );
}
