import type { ReactNode } from 'react';

export type SectionTone = 'white' | 'subtle' | 'dark';

export interface SectionProps {
  id?: string;
  tone?: SectionTone;
  bordered?: boolean;
  compact?: boolean;
  children: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<SectionTone, string> = {
  white: 'bg-white text-[#171A20]',
  subtle: 'bg-[#F4F4F4] text-[#171A20]',
  dark: 'bg-[#0B0C0E] text-white',
};

export function Section({
  id,
  tone = 'white',
  bordered = false,
  compact = false,
  children,
  className = '',
}: SectionProps) {
  return (
    <section
      id={id}
      className={[
        TONE_CLASSES[tone],
        bordered ? 'border-t border-[#E5E7EB]' : '',
        compact ? 'py-12 sm:py-16' : 'py-16 sm:py-24',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </section>
  );
}
