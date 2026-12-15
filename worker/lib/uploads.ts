import type { Visibility } from '../../shared/types';
import { signPayload, verifySignedPayload } from './crypto';

export const SINGLE_UPLOAD_LIMIT = 16 * 1024 * 1024;
export const MAX_FILE_SIZE = 100 * 1024 * 1024 * 1024;
const MIB = 1024 * 1024;
const MIN_PART_SIZE = 8 * MIB;
const MAX_PART_SIZE = 64 * MIB;
const MAX_PARTS = 10_000;

export type UploadMode = 'single' | 'multipart';
export type UploadTokenScope = 'admin' | 'upload-key';

export interface UploadTokenPayload {
  exp: number;
  scope: UploadTokenScope;
  /** scope 为 upload-key 时对应的上传密钥 ID。 */
  keyId?: string;
  mode: UploadMode;
  fileId: string;
  key: string;
  parentId: string | null;
  name: string;
  size: number;
  contentType: string;
  visibility?: Visibility;
  uploadId?: string;
  partSize?: number;
  partCount?: number;
}

export function computePartSize(size: number): number {
  const needed = Math.ceil(size / 9_000);
  const rounded = Math.ceil(needed / MIB) * MIB;
  return Math.min(MAX_PART_SIZE, Math.max(MIN_PART_SIZE, rounded));
}

export function buildMultipartPlan(size: number): {
  partSize: number;
  partCount: number;
} {
  const partSize = computePartSize(size);
  const partCount = Math.ceil(size / partSize);
  if (!Number.isFinite(partCount) || partCount < 1 || partCount > MAX_PARTS) {
    throw new Error('FILE_TOO_LARGE');
  }
  return { partSize, partCount };
}

export async function signUploadToken(
  payload: UploadTokenPayload,
  secret: string,
): Promise<string> {
  return signPayload(payload, secret);
}

export async function verifyUploadToken(
  token: string,
  secret: string,
): Promise<UploadTokenPayload | null> {
  const payload = await verifySignedPayload<UploadTokenPayload>(token, secret);
  if (
    !payload ||
    (payload.scope !== 'admin' && payload.scope !== 'upload-key') ||
    (payload.mode !== 'single' && payload.mode !== 'multipart') ||
    typeof payload.fileId !== 'string' ||
    typeof payload.key !== 'string' ||
    typeof payload.name !== 'string' ||
    typeof payload.size !== 'number' ||
    typeof payload.contentType !== 'string'
  ) {
    return null;
  }
  return payload;
}

export function hasValidUploadKeyFields(payload: UploadTokenPayload): boolean {
  return (
    payload.key === `files/${payload.fileId}` &&
    payload.name.length > 0 &&
    payload.name.length <= 120 &&
    Number.isSafeInteger(payload.size) &&
    payload.size >= 0
  );
}