export interface MetricItem {
  value: string;
  label: string;
}

export interface MetricRowProps {
  items: MetricItem[];
  className?: string;
}

export function MetricRow({ items, className = '' }: MetricRowProps) {
  return (
    <div
      className={['grid grid-cols-2 gap-6 sm:grid-cols-4 sm:gap-8', className]
        .filter(Boolean)
        .join(' ')}
    >
      {items.map((item) => (
        <div key={item.label} className="flex flex-col gap-1.5">
          <span className="font-display text-[24px] font-medium leading-none tracking-[-0.02em] text-[#171A20] sm:text-[32px]">
            {item.value}
          </span>
          <span className="text-[13px] text-[#5C5E62]">{item.label}</span>
        </div>
      ))}
    </div>
  );
}
