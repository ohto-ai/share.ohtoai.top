import { AlertCircle, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';

const PREVIEW_BYTES = 512 * 1024;

interface Props {
  url: string;
}

function totalFromContentRange(value: string | null): number | null {
  if (!value) return null;
  const match = /\/(\d+)\s*$/.exec(value);
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) ? total : null;
}

export function TextPreview({ url }: Props) {
  const [text, setText] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setText('');

    fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Range: `bytes=0-${PREVIEW_BYTES - 1}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`无法读取文件内容（${response.status}）`);
        }
        const total = totalFromContentRange(
          response.headers.get('content-range'),
        );
        const body = await response.text();
        if (controller.signal.aborted) return;
        setText(body);
        setTruncated(
          (total !== null && total > PREVIEW_BYTES) ||
            body.length >= PREVIEW_BYTES,
        );
      })
      .catch((caught: unknown) => {
        if (caught instanceof DOMException && caught.name === 'AbortError') {
          return;
        }
        setError(
          caught instanceof Error ? caught.message : '加载文本预览失败',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [url]);

  if (loading) {
    return (
      <div className="text-preview-loading">
        <Loader2 size={18} className="spin" />
        正在加载文本预览…
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-preview-error">
        <AlertCircle size={16} />
        {error}
      </div>
    );
  }

  return (
    <div className="text-preview-wrap">
      <pre className="text-preview">{text || '（这是一个空文件）'}</pre>
      {truncated ? (
        <div className="preview-note">
          仅显示前 512 KB，完整内容请下载文件查看。
        </div>
      ) : null}
    </div>
  );
}