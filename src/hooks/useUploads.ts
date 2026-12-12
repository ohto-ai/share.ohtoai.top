import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { errorMessage } from '../lib/api';
import { isUploadCancelled, uploadFile } from '../lib/upload';

export type UploadStatus =
  | 'queued'
  | 'uploading'
  | 'done'
  | 'error'
  | 'cancelled';

export interface UploadItem {
  id: string;
  file: File;
  fileName: string;
  size: number;
  targetFolderId: string;
  status: UploadStatus;
  progress: number;
  error?: string;
}

interface Options {
  onUploaded: (folderId: string) => void;
}

export function useUploads({ onUploaded }: Options) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const processing = useRef(false);
  const onUploadedRef = useRef(onUploaded);

  useEffect(() => {
    onUploadedRef.current = onUploaded;
  }, [onUploaded]);

  const enqueue = useCallback((files: File[], targetFolderId: string) => {
    if (files.length === 0) return;
    const next: UploadItem[] = files.map((file) => ({
      id: crypto.randomUUID(),
      file,
      fileName: file.name,
      size: file.size,
      targetFolderId,
      status: 'queued',
      progress: 0,
    }));
    setItems((current) => [...current, ...next]);
  }, []);

  const cancel = useCallback((id: string) => {
    setItems((current) =>
      current.map((item) =>
        item.id === id &&
        (item.status === 'queued' || item.status === 'uploading')
          ? { ...item, status: 'cancelled' }
          : item,
      ),
    );
    controllers.current.get(id)?.abort();
  }, []);

  const retry = useCallback((id: string) => {
    setItems((current) =>
      current.map((item) =>
        item.id === id &&
        (item.status === 'error' || item.status === 'cancelled')
          ? { ...item, status: 'queued', progress: 0, error: undefined }
          : item,
      ),
    );
  }, []);

  const clearFinished = useCallback(() => {
    setItems((current) =>
      current.filter(
        (item) =>
          item.status !== 'done' &&
          item.status !== 'error' &&
          item.status !== 'cancelled',
      ),
    );
  }, []);

  useEffect(() => {
    if (processing.current) return;
    const next = items.find((item) => item.status === 'queued');
    if (!next) return;

    processing.current = true;
    const controller = new AbortController();
    controllers.current.set(next.id, controller);

    setItems((current) =>
      current.map((item) =>
        item.id === next.id
          ? {
              ...item,
              status: 'uploading',
              progress: 0,
              error: undefined,
            }
          : item,
      ),
    );

    void uploadFile(next.file, next.targetFolderId, {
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
      .then(() => {
        setItems((current) =>
          current.map((item) =>
            item.id === next.id
              ? { ...item, status: 'done', progress: 1 }
              : item,
          ),
        );
        onUploadedRef.current(next.targetFolderId);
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
        controllers.current.delete(next.id);
        processing.current = false;
        setItems((current) => [...current]);
      });
  }, [items]);

  const activeCount = items.filter(
    (item) => item.status === 'queued' || item.status === 'uploading',
  ).length;

  return {
    items,
    activeCount,
    enqueue,
    cancel,
    retry,
    clearFinished,
  };
}