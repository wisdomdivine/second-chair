import type { ReactNode } from 'react';

export interface DetailRowProps {
  label: string;
  value: ReactNode;
  description?: string;
  action?: ReactNode;
}

export function DetailRow({ label, value, description, action }: DetailRowProps) {
  return (
    <div className="flex flex-col justify-between gap-4 border-b border-[#E5E7EB] py-5 sm:flex-row sm:items-center sm:py-6">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="break-words text-[15px] font-medium text-[#171A20]">{label}</span>
        {description ? (
          <span className="break-words text-[14px] leading-relaxed text-[#5C5E62]">
            {description}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 sm:shrink-0 sm:justify-end sm:gap-6">
        <span className="text-[14px] text-[#171A20]">{value}</span>
        {action}
      </div>
    </div>
  );
}
