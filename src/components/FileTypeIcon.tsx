import {
  File,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  type LucideIcon,
} from 'lucide-react';
import { categoryFor, type FileTone } from '../lib/format';

const ICONS: Record<FileTone, LucideIcon> = {
  image: ImageIcon,
  video: Film,
  audio: Music,
  pdf: FileText,
  archive: FileArchive,
  code: FileCode,
  sheet: FileSpreadsheet,
  text: FileText,
  other: File,
};

interface Props {
  name: string;
  contentType: string;
  size?: 'sm' | 'md' | 'lg';
}

export function FileTypeIcon({ name, contentType, size = 'md' }: Props) {
  const tone = categoryFor(name, contentType);
  const Icon = ICONS[tone];

  return (
    <span
      className={`type-icon tone-${tone} type-icon-${size}`}
      aria-hidden
    >
      <Icon size={size === 'lg' ? 30 : size === 'sm' ? 17 : 21} />
    </span>
  );
}