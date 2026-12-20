import React from "react";

export function BrandMark({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <path
        d="M9.5 6.75h13a1.75 1.75 0 0 1 1.75 1.75v16.1a.65.65 0 0 1-1.03.52L16 19.75l-7.22 5.37a.65.65 0 0 1-1.03-.52V8.5A1.75 1.75 0 0 1 9.5 6.75Z"
        fill="var(--brand-mark-fg, #111318)"
      />
      <path
        d="M12.75 14.35a2.1 2.1 0 0 1 1.92-2.09 2.75 2.75 0 0 1 5.02.86 1.85 1.85 0 0 1-.14 3.69H14.5a1.85 1.85 0 0 1-1.75-2.46Z"
        fill="currentColor"
      />
    </svg>
  );
}
