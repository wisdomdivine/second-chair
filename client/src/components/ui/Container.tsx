import type { ReactNode } from 'react';

export interface ContainerProps {
  children: ReactNode;
  narrow?: boolean;
  className?: string;
}

export function Container({ children, narrow = false, className = '' }: ContainerProps) {
  return (
    <div
      className={[
        'mx-auto w-full px-6 sm:px-10',
        narrow ? 'max-w-[720px]' : 'max-w-[1160px]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  );
}
