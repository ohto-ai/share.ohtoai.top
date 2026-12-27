import type {
  AdminBrowseResponse,
  AdminFileCard,
  AdminFolder,
  AdminSession,
  AdminTreeResponse,
  ApiErrorBody,
  CreateDirectLinkResponse,
  CreateFolderInput,
  CreateUploadKeyFolderResponse,
  CreateUploadKeyInput,
  CreateUploadKeyResponse,
  DeleteDirectLinkResponse,
  DeleteNodeResponse,
  DeleteUploadKeyResponse,
  DirectLinkListResponse,
  FilePageResponse,
  FolderPageResponse,
  MoveNodeResponse,
  PublicUploadedFileResponse,
  PublicUploadInitRequest,
  PublicUploadKeyInfo,
  SiteSettings,
  UpdateFileInput,
  UpdateFolderInput,
  UploadedFileResponse,
  UploadInitRequest,
  UploadInitResponse,
  UploadKeyListResponse,
  UnlockResponse,
} from '../../shared/types';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly data?: ApiErrorBody;

  constructor(
    status: number,
    message: string,
    code?: string,
    data?: ApiErrorBody,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function parseError(response: Response): Promise<ApiError> {
  let body: ApiErrorBody | undefined;
  try {
    body = (await response.json()) as ApiErrorBody;
  } catch {
    body = undefined;
  }
  return new ApiError(
    response.status,
    body?.error ?? `请求失败（${response.status}）`,
    body?.code,
    body,
  );
}

async function request<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new ApiError(
      0,
      '网络请求失败，请检查连接后重试',
      'NETWORK_ERROR',
    );
  }

  if (!response.ok) {
    throw await parseError(response);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new ApiError(
      0,
      '收到非预期的响应，请刷新页面后重试',
      'BAD_RESPONSE',
    );
  }

  return (await response.json()) as T;
}

export const api = {
  getSite(): Promise<SiteSettings> {
    return request('/api/site');
  },

  browseFolder(id = 'root'): Promise<FolderPageResponse> {
    return request(`/api/folders/${encodeURIComponent(id)}`);
  },

  getFile(id: string): Promise<FilePageResponse> {
    return request(`/api/files/${encodeURIComponent(id)}`);
  },

  unlockFolder(id: string, password: string): Promise<UnlockResponse> {
    return request(`/api/folders/${encodeURIComponent(id)}/unlock`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  },

  admin: {
    session(): Promise<AdminSession> {
      return request('/api/admin/session');
    },

    logout(): Promise<{ ok: true }> {
      return request('/api/admin/logout', { method: 'POST' });
    },

    tree(): Promise<AdminTreeResponse> {
      return request('/api/admin/tree');
    },

    browse(id = 'root'): Promise<AdminBrowseResponse> {
      return request(`/api/admin/folders/${encodeURIComponent(id)}`);
    },

    createFolder(input: CreateFolderInput): Promise<{ folder: AdminFolder }> {
      return request('/api/admin/folders', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    updateFolder(
      id: string,
      input: UpdateFolderInput,
    ): Promise<{ folder: AdminFolder }> {
      return request(`/api/admin/folders/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },

    updateFile(
      id: string,
      input: UpdateFileInput,
    ): Promise<{ file: AdminFileCard }> {
      return request(`/api/admin/files/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },

    aiDescribeNode(id: string): Promise<{ description: string }> {
      return request(
        `/api/admin/nodes/${encodeURIComponent(id)}/ai-description`,
        { method: 'POST' },
      );
    },

    deleteNode(id: string): Promise<DeleteNodeResponse> {
      return request(`/api/admin/nodes/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    moveNode(id: string, parentId: string): Promise<MoveNodeResponse> {
      return request(
        `/api/admin/nodes/${encodeURIComponent(id)}/move`,
        {
          method: 'POST',
          body: JSON.stringify({ parentId }),
        },
      );
    },

    getSettings(): Promise<SiteSettings> {
      return request('/api/admin/settings');
    },

    updateSettings(input: Partial<SiteSettings>): Promise<SiteSettings> {
      return request('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },

    listDirectLinks(fileId: string): Promise<DirectLinkListResponse> {
      return request(
        `/api/admin/files/${encodeURIComponent(fileId)}/direct-links`,
      );
    },

    createDirectLink(
      fileId: string,
      expiresAt: number | null,
    ): Promise<CreateDirectLinkResponse> {
      return request(
        `/api/admin/files/${encodeURIComponent(fileId)}/direct-links`,
        {
          method: 'POST',
          body: JSON.stringify({ expiresAt }),
        },
      );
    },

    deleteDirectLink(id: string): Promise<DeleteDirectLinkResponse> {
      return request(`/api/admin/direct-links/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    listUploadKeys(): Promise<UploadKeyListResponse> {
      return request('/api/admin/upload-keys');
    },

    createUploadKey(
      input: CreateUploadKeyInput,
    ): Promise<CreateUploadKeyResponse> {
      return request('/api/admin/upload-keys', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    deleteUploadKey(id: string): Promise<DeleteUploadKeyResponse> {
      return request(`/api/admin/upload-keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    initUpload(input: UploadInitRequest): Promise<UploadInitResponse> {
      return request('/api/admin/uploads', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    completeUpload(
      token: string,
      parts: { partNumber: number; etag: string }[],
    ): Promise<UploadedFileResponse> {
      return request('/api/admin/uploads/complete', {
        method: 'POST',
        body: JSON.stringify({ parts }),
        headers: { 'x-upload-token': token },
      });
    },

    abortUpload(token: string): Promise<{ ok: true }> {
      return request('/api/admin/uploads/abort', {
        method: 'POST',
        headers: { 'x-upload-token': token },
      });
    },
  },

  upload: {
    info(key: string): Promise<PublicUploadKeyInfo> {
      return request(`/api/upload/${encodeURIComponent(key)}`);
    },

    createFolder(
      key: string,
      input: { parentId?: string; name: string },
    ): Promise<CreateUploadKeyFolderResponse> {
      return request(`/api/upload/${encodeURIComponent(key)}/folders`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    init(
      key: string,
      input: PublicUploadInitRequest,
    ): Promise<UploadInitResponse> {
      return request(`/api/upload/${encodeURIComponent(key)}/files`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    complete(
      token: string,
      parts: { partNumber: number; etag: string }[],
    ): Promise<PublicUploadedFileResponse> {
      return request('/api/upload/files/complete', {
        method: 'POST',
        body: JSON.stringify({ parts }),
        headers: { 'x-upload-token': token },
      });
    },

    abort(token: string): Promise<{ ok: true }> {
      return request('/api/upload/files/abort', {
        method: 'POST',
        headers: { 'x-upload-token': token },
      });
    },
  },
};

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function errorMessage(error: unknown): string {
  if (isApiError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return '发生未知错误';
}