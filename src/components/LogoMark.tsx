import { useId } from 'react';

interface LogoMarkProps {
  size?: number;
  className?: string;
}

/**
 * 站点标志：蓝色方块 + 白色文件夹 + 向上的分享箭头。
 * 纯图形，不依赖站点名称文字。
 */
export function LogoMark({ size = 34, className }: LogoMarkProps) {
  const gradientId = `logo-gradient-${useId().replace(/:/g, '')}`;

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id={gradientId}
          x1="8"
          y1="4"
          x2="56"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#3b82f6" />
          <stop offset="1" stopColor="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" fill={`url(#${gradientId})`} />
      <path d="M12 18h14l4 5h22v24H12V18Z" fill="#ffffff" />
      <path d="M32 28l10 9h-6v7h-8v-7h-6z" fill="#1d4ed8" />
    </svg>
  );
}
