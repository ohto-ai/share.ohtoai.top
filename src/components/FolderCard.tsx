import { ArrowUpRight, EyeOff, Folder, LockKeyhole } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { FolderCard as FolderCardType } from '../../shared/types';
import { formatRelative } from '../lib/format';

interface Props {
  folder: FolderCardType;
}

export function FolderCard({ folder }: Props) {
  const isPrivate = folder.visibility === 'private';
  const countText =
    folder.childCount > 0 ? `${folder.childCount} 个项目` : '空文件夹';

  return (
    <Link
      to={`/f/${folder.id}`}
      className={`folder-card${folder.locked ? ' is-locked' : ''}`}
    >
      <span className="folder-card-top">
        <span className="folder-icon" aria-hidden>
          <Folder size={23} />
          {folder.locked ? (
            <span className="folder-lock-dot">
              <LockKeyhole size={11} />
            </span>
          ) : null}
        </span>
        <ArrowUpRight size={16} className="folder-arrow" aria-hidden />
      </span>

      <span className="folder-card-body">
        <span className="folder-name">{folder.name}</span>
        {folder.description ? (
          <span className="folder-description">{folder.description}</span>
        ) : null}
      </span>

      <span className="folder-card-foot">
        <span>{countText}</span>
        <span className="folder-foot-dot">·</span>
        <span>{formatRelative(folder.updatedAt)}</span>
        {folder.locked ? (
          <span className="folder-state folder-state-lock">
            <LockKeyhole size={11} aria-hidden />
            密码
          </span>
        ) : isPrivate ? (
          <span className="folder-state folder-state-private">
            <EyeOff size={11} aria-hidden />
            私密
          </span>
        ) : null}
      </span>
    </Link>
  );
}