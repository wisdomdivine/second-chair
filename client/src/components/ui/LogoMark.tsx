export interface LogoMarkProps {
  variant?: 'black' | 'white';
  size?: number;
  className?: string;
}

export function LogoMark({ variant = 'black', size = 34, className = '' }: LogoMarkProps) {
  const stroke = variant === 'white' ? '#FFFFFF' : '#171A20';
  const height = Math.round((size * 40) / 64);

  return (
    <svg
      width={size}
      height={height}
      viewBox="0 0 64 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <rect x="4" y="6" width="34" height="28" rx="9" stroke={stroke} strokeWidth="4.5" />
      <path
        d="M38 14.5H53.5C57.09 14.5 60 17.41 60 21V24.5"
        stroke={stroke}
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
