import type {
  AdminFileCard,
  PublicUploadedFile,
  PublicUploadedFileResponse,
  UploadedFileResponse,
  UploadedPart,
  UploadInitResponse,
} from '../../shared/types';
import { ApiError, api, isApiError } from './api';

interface XhrOptions {
  method: 'PUT' | 'POST';
  headers?: Record<string, string>;
  body?: XMLHttpRequestBodyInit | null;
  signal?: AbortSignal;
  onProgress?: (loaded: number) => void;
}

function sendXhr<T>(url: string, options: XhrOptions): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new ApiError(0, '已取消上传', 'ABORTED'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open(options.method, url, true);
    xhr.withCredentials = true;
    xhr.responseType = 'text';

    for (const [key, value] of Object.entries(options.headers ?? {})) {
      xhr.setRequestHeader(key, value);
    }

    const onAbort = () => xhr.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        options.onProgress?.(event.loaded);
      }
    };

    xhr.onload = () => {
      cleanup();
      let data: unknown = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        data = null;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        if (data === null) {
          reject(
            new ApiError(
              0,
              '服务器返回了空响应，登录会话可能已过期',
              'BAD_RESPONSE',
            ),
          );
          return;
        }
        resolve(data as T);
        return;
      }

      const body =
        data && typeof data === 'object'
          ? (data as { error?: string; code?: string })
          : undefined;
      reject(
        new ApiError(
          xhr.status,
          body?.error ?? `上传失败（${xhr.status}）`,
          body?.code,
        ),
      );
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new ApiError(
          0,
          '网络错误，上传失败，请检查连接后重试',
          'NETWORK_ERROR',
        ),
      );
    };

    xhr.onabort = () => {
      cleanup();
      reject(new ApiError(0, '已取消上传', 'ABORTED'));
    };

    xhr.ontimeout = () => {
      cleanup();
      reject(new ApiError(0, '上传超时', 'TIMEOUT'));
    };

    options.onProgress?.(0);
    xhr.send(options.body ?? null);
  });
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError(0, '已取消上传', 'ABORTED'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    const abort = () => {
      window.clearTimeout(timer);
      reject(new ApiError(0, '已取消上传', 'ABORTED'));
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function isRetryable(error: unknown): boolean {
  if (!isApiError(error)) return false;
  if (error.status === 0 && error.code !== 'ABORTED') return true;
  if (error.status >= 500) return true;
  return error.code === 'UPLOAD_PART_FAILED' || error.code === 'TIMEOUT';
}

async function withRetry<T>(
  task: () => Promise<T>,
  signal: AbortSignal | undefined,
  attempts = 3,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (
        signal?.aborted ||
        !isRetryable(error) ||
        attempt === attempts - 1
      ) {
        throw error;
      }
      await delay(450 * 2 ** attempt, signal);
    }
  }
  throw lastError;
}

export function isUploadCancelled(error: unknown): boolean {
  return isApiError(error) && error.code === 'ABORTED';
}

export interface UploadOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

interface UploadedFileLike {
  id: string;
  name: string;
  size: number;
}

interface UploadResponseLike {
  file: UploadedFileLike;
}

async function performUpload<T extends UploadResponseLike>(
  file: File,
  initUpload: () => Promise<UploadInitResponse>,
  urls: { single: string; part: string },
  completeUpload: (token: string, parts: UploadedPart[]) => Promise<T>,
  abortUpload: (token: string) => Promise<unknown>,
  options: UploadOptions = {},
): Promise<T> {
  const { signal, onProgress } = options;

  const init = await initUpload();
  const token = init.token;
  let lastReported = 0;
  const report = (loaded: number, force = false) => {
    const now = performance.now();
    if (!force && now - lastReported < 80) return;
    lastReported = now;
    const fraction = file.size > 0 ? Math.min(1, loaded / file.size) : 1;
    onProgress?.(fraction);
  };

  try {
    if (init.mode === 'single') {
      const response = await withRetry(
        () =>
          sendXhr<T>(urls.single, {
            method: 'PUT',
            headers: { 'x-upload-token': token },
            body: file,
            signal,
            onProgress: (loaded) => report(loaded),
          }),
        signal,
      );
      onProgress?.(1);
      return response;
    }

    const parts: UploadedPart[] = [];
    const partCount = init.partCount;
    const partSize = init.partSize;

    for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
      if (signal?.aborted) {
        throw new ApiError(0, '已取消上传', 'ABORTED');
      }
      const start = (partNumber - 1) * partSize;
      const end = Math.min(file.size, start + partSize);
      const chunk = file.slice(start, end);

      const part = await withRetry(
        () =>
          sendXhr<UploadedPart>(urls.part, {
            method: 'PUT',
            headers: {
              'x-upload-token': token,
              'x-part-number': String(partNumber),
            },
            body: chunk,
            signal,
            onProgress: (loaded) => report(start + loaded),
          }),
        signal,
      );

      parts.push({
        partNumber: part.partNumber,
        etag: part.etag,
      });
      report(end, true);
    }

    const response = await completeUpload(token, parts);
    onProgress?.(1);
    return response;
  } catch (error) {
    if (
      init.mode === 'multipart' &&
      (signal?.aborted || isUploadCancelled(error))
    ) {
      void abortUpload(token).catch(() => undefined);
    }
    throw error;
  }
}

export async function uploadFile(
  file: File,
  parentId: string,
  options: UploadOptions = {},
): Promise<AdminFileCard> {
  const response = await performUpload<UploadedFileResponse>(
    file,
    () =>
      api.admin.initUpload({
        parentId,
        name: file.name,
        size: file.size,
        contentType: file.type || undefined,
      }),
    { single: '/api/admin/uploads/single', part: '/api/admin/uploads/part' },
    (token, parts) => api.admin.completeUpload(token, parts),
    (token) => api.admin.abortUpload(token),
    options,
  );
  return response.file;
}

export async function uploadKeyFile(
  secret: string,
  file: File,
  parentId: string,
  options: UploadOptions = {},
): Promise<PublicUploadedFile> {
  const response = await performUpload<PublicUploadedFileResponse>(
    file,
    () =>
      api.upload.init(secret, {
        parentId,
        name: file.name,
        size: file.size,
        contentType: file.type || undefined,
      }),
    { single: '/api/upload/files/single', part: '/api/upload/files/part' },
    (token, parts) => api.upload.complete(token, parts),
    (token) => api.upload.abort(token),
    options,
  );
  return response.file;
}
