import {
  CornerDownRight,
  EyeOff,
  Globe,
  LockKeyhole,
  type LucideIcon,
} from 'lucide-react';
import type { Visibility } from '../../../shared/types';

const LABELS: Record<Visibility, { label: string; icon: LucideIcon }> = {
  inherit: { label: '继承', icon: CornerDownRight },
  public: { label: '公开', icon: Globe },
  password: { label: '密码', icon: LockKeyhole },
  private: { label: '私密', icon: EyeOff },
};

export function VisibilityBadge({
  visibility,
}: {
  visibility: Visibility;
}) {
  const meta = LABELS[visibility];
  const Icon = meta.icon;
  return (
    <span className={`vis-badge vis-${visibility}`}>
      <Icon size={11} aria-hidden />
      {meta.label}
    </span>
  );
}