export type Visibility = 'inherit' | 'public' | 'password' | 'private';
export type NodeKind = 'folder' | 'file';

export interface SiteSettings {
  siteName: string;
  siteDescription: string;
  footerText: string;
}

export interface Breadcrumb {
  id: string;
  name: string;
}

export interface FolderInfo {
  id: string;
  name: string;
  description: string | null;
  visibility: Visibility;
}

export interface FolderCard {
  kind: 'folder';
  id: string;
  name: string;
  description: string | null;
  visibility: Visibility;
  locked: boolean;
  childCount: number;
  updatedAt: number;
}

export interface FileCard {
  kind: 'file';
  id: string;
  name: string;
  description: string | null;
  size: number;
  contentType: string;
  updatedAt: number;
  downloadCount: number;
}

export type BrowseChild = FolderCard | FileCard;

export interface BrowseResponse {
  locked: false;
  folder: FolderInfo;
  breadcrumbs: Breadcrumb[];
  children: BrowseChild[];
  viewerAdmin: boolean;
}

export interface LockedFolderRef {
  id: string;
  name: string;
  description: string | null;
}

export interface LockedResponse {
  locked: true;
  reason: 'password';
  folder: FolderInfo;
  lockedFolder: LockedFolderRef;
  breadcrumbs: Breadcrumb[];
  viewerAdmin: boolean;
}

export type FolderPageResponse = BrowseResponse | LockedResponse;

export interface FileDetail {
  locked: false;
  id: string;
  name: string;
  description: string | null;
  size: number;
  contentType: string;
  updatedAt: number;
  downloadCount: number;
  parentId: string | null;
  breadcrumbs: Breadcrumb[];
  viewerAdmin: boolean;
  contentUrl: string;
  downloadUrl: string;
}

export interface FileLockedResponse {
  locked: true;
  reason: 'password';
  lockedFolder: LockedFolderRef;
  breadcrumbs: Breadcrumb[];
  file: { id: string; name: string };
  viewerAdmin: boolean;
}

export type FilePageResponse = FileDetail | FileLockedResponse;

export interface UnlockResponse {
  ok: true;
  expiresAt: number;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  lockedFolder?: LockedFolderRef;
  retryAfter?: number;
}

export interface AdminSession {
  email: string;
  name?: string;
  /** ohtoai Gravatar 代理地址，根据 SSO 邮箱生成。 */
  avatarUrl: string | null;
  dev: boolean;
}

export interface AdminStats {
  folderCount: number;
  fileCount: number;
  totalSize: number;
  downloadCount: number;
}

export interface AdminFolder {
  id: string;
  parentId: string | null;
  name: string;
  description: string | null;
  visibility: Visibility;
  hasPassword: boolean;
  updatedAt: number;
}

export interface AdminTreeResponse {
  folders: AdminFolder[];
  stats: AdminStats;
}

export interface AdminFolderCard extends AdminFolder {
  kind: 'folder';
  childCount: number;
}

export interface AdminFileCard {
  kind: 'file';
  id: string;
  parentId: string | null;
  name: string;
  description: string | null;
  size: number;
  contentType: string;
  updatedAt: number;
  downloadCount: number;
}

export type AdminChild = AdminFolderCard | AdminFileCard;

export interface AdminBrowseResponse {
  folder: AdminFolder;
  breadcrumbs: Breadcrumb[];
  children: AdminChild[];
}

export interface CreateFolderInput {
  parentId: string;
  name: string;
  description?: string;
  visibility?: Visibility;
  password?: string;
}

export interface UpdateFolderInput {
  name?: string;
  description?: string | null;
  visibility?: Visibility;
  password?: string | null;
}

export interface UpdateFileInput {
  name?: string;
  description?: string | null;
}

export interface UploadInitRequest {
  parentId: string;
  name: string;
  size: number;
  contentType?: string;
}

export interface UploadInitResponse {
  mode: 'single' | 'multipart';
  token: string;
  partSize: number;
  partCount: number;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

export interface UploadedFileResponse {
  file: AdminFileCard;
}

export interface DeleteNodeResponse {
  ok: true;
  deletedFiles: number;
  deletedFolders: number;
}

export interface MoveNodeResponse {
  ok: true;
  moved: boolean;
  node: {
    id: string;
    parentId: string | null;
    name: string;
    kind: NodeKind;
  };
}

export interface AdminDirectLink {
  id: string;
  nodeId: string;
  token: string;
  /** 站内路径，例如 `/d/<token>`。 */
  path: string;
  createdAt: number;
  expiresAt: number | null;
  downloadCount: number;
  expired: boolean;
}

export interface DirectLinkListResponse {
  links: AdminDirectLink[];
}

export interface CreateDirectLinkResponse {
  link: AdminDirectLink;
}

export interface DeleteDirectLinkResponse {
  ok: true;
}

export type UploadKeyMode = 'single' | 'multi';

export interface AdminUploadKey {
  id: string;
  name: string;
  mode: UploadKeyMode;
  parentId: string | null;
  targetPath: string;
  createdAt: number;
  expiresAt: number;
  fileName: string | null;
  size: number | null;
  md5: string | null;
  sha1: string | null;
  sha256: string | null;
  maxFiles: number | null;
  maxTotalSize: number | null;
  allowedExtensions: string[] | null;
  allowSubfolders: boolean;
  usedFiles: number;
  usedBytes: number;
  completed: boolean;
  expired: boolean;
  exhausted: boolean;
}

export interface UploadKeyListResponse {
  keys: AdminUploadKey[];
}

export interface CreateUploadKeyInput {
  name: string;
  parentId: string;
  mode: UploadKeyMode;
  expiresAt: number;
  fileName?: string | null;
  size?: number | null;
  md5?: string | null;
  sha1?: string | null;
  sha256?: string | null;
  maxFiles?: number | null;
  maxTotalSize?: number | null;
  allowedExtensions?: string[] | null;
  allowSubfolders?: boolean;
}

export interface CreateUploadKeyResponse {
  uploadKey: AdminUploadKey;
  /** 密钥明文仅在创建时返回一次。 */
  secret: string;
  /** 上传页站内路径，例如 `/upload?key=...`。 */
  path: string;
}

export interface DeleteUploadKeyResponse {
  ok: true;
}

export interface UploadKeyFolderInfo {
  id: string;
  parentId: string | null;
  name: string;
}

export interface PublicUploadKeyTarget {
  id: string | null;
  name: string;
  path: string;
}

export interface PublicUploadKeyInfo {
  name: string;
  mode: UploadKeyMode;
  targetFolder: PublicUploadKeyTarget;
  createdAt: number;
  expiresAt: number;
  fileName: string | null;
  size: number | null;
  md5: string | null;
  sha1: string | null;
  sha256: string | null;
  completed: boolean;
  maxFiles: number | null;
  maxTotalSize: number | null;
  allowedExtensions: string[] | null;
  allowSubfolders: boolean;
  usedFiles: number;
  usedBytes: number;
}

export interface PublicUploadInitRequest {
  parentId?: string;
  name: string;
  size: number;
  contentType?: string;
}

export interface PublicUploadedFile {
  id: string;
  name: string;
  size: number;
}

export interface PublicUploadedFileResponse {
  file: PublicUploadedFile;
}

export interface CreateUploadKeyFolderResponse {
  folder: UploadKeyFolderInfo;
}