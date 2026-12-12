export type FileTone =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'archive'
  | 'code'
  | 'sheet'
  | 'text'
  | 'other';

export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'none';

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** exponent;
  const digits = value >= 100 || exponent === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[exponent]}`;
}

export function formatDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  return DATE_FORMATTER.format(new Date(timestamp));
}

const COMPACT_COUNT_FORMATTER = new Intl.NumberFormat('zh-CN', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  return COMPACT_COUNT_FORMATTER.format(Math.trunc(value));
}

export function formatCountExact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  return Math.trunc(value).toLocaleString('zh-CN');
}

export function formatDateTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  return DATE_TIME_FORMATTER.format(new Date(timestamp));
}

export function formatRelative(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  const now = new Date();
  const then = new Date(timestamp);
  const startToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startThen = new Date(
    then.getFullYear(),
    then.getMonth(),
    then.getDate(),
  ).getTime();
  const days = Math.round((startToday - startThen) / 86_400_000);
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days > 1 && days < 7) return `${days} 天前`;
  return formatDate(timestamp);
}

export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  if (index <= 0 || index === name.length - 1) return '';
  return name.slice(index + 1).toLowerCase();
}

const CODE_EXTENSIONS = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'go', 'rs', 'java', 'c',
  'cpp', 'h', 'hpp', 'cs', 'rb', 'php', 'swift', 'kt', 'sh', 'bash',
  'zsh', 'ps1', 'sql', 'html', 'htm', 'css', 'scss', 'less', 'vue',
  'svelte', 'astro', 'toml', 'ini', 'conf', 'dockerfile', 'makefile',
]);

const SHEET_EXTENSIONS = new Set(['xls', 'xlsx', 'csv', 'tsv', 'numbers', 'ods']);
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'log', 'json', 'jsonl', 'xml', 'yaml', 'yml',
  'pdf', 'epub',
]);

export function categoryFor(name: string, contentType: string): FileTone {
  const mime = contentType.split(';', 1)[0].trim().toLowerCase();
  const extension = extensionOf(name);

  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico'].includes(extension)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv'].includes(extension)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac', 'opus'].includes(extension)) {
    return 'audio';
  }
  if (mime === 'application/pdf' || extension === 'pdf') return 'pdf';
  if (
    mime.includes('zip') ||
    mime.includes('compressed') ||
    mime.includes('tar') ||
    ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(extension)
  ) {
    return 'archive';
  }
  if (SHEET_EXTENSIONS.has(extension)) return 'sheet';
  if (CODE_EXTENSIONS.has(extension) || mime.includes('javascript') || mime.includes('json')) {
    return 'code';
  }
  if (
    TEXT_EXTENSIONS.has(extension) ||
    mime.startsWith('text/') ||
    mime.includes('word') ||
    mime.includes('document')
  ) {
    return 'text';
  }
  return 'other';
}

const TONE_LABELS: Record<FileTone, string> = {
  image: '图片',
  video: '视频',
  audio: '音频',
  pdf: 'PDF',
  archive: '压缩包',
  code: '代码',
  sheet: '表格',
  text: '文档',
  other: '文件',
};

export function toneLabel(tone: FileTone): string {
  return TONE_LABELS[tone];
}

export function previewKindFor(contentType: string): PreviewKind {
  const mime = contentType.split(';', 1)[0].trim().toLowerCase();
  if (mime.startsWith('image/') && mime !== 'image/svg+xml') return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf') return 'pdf';
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/x-ndjson'
  ) {
    return 'text';
  }
  return 'none';
}

export function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '·';
  const chars = Array.from(trimmed);
  const first = chars[0];
  if (/[a-z]/i.test(first)) {
    return chars.slice(0, 2).join('').toUpperCase();
  }
  return first;
}

export function humanFileType(name: string, contentType: string): string {
  const extension = extensionOf(name);
  if (extension) return extension.toUpperCase();
  const mime = contentType.split(';', 1)[0].trim();
  return mime || 'FILE';
}

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
}

export function publicFolderUrl(id: string): string {
  return `${window.location.origin}/f/${id}`;
}

export function publicFileUrl(id: string): string {
  return `${window.location.origin}/v/${id}`;
}

export function downloadUrl(id: string): string {
  return `/api/files/${id}/content?download=1`;
}

export function adminDownloadUrl(id: string): string {
  return `${downloadUrl(id)}&admin=1`;
}

export function contentUrl(id: string): string {
  return `/api/files/${id}/content`;
}