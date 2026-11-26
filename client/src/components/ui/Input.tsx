import type { InputHTMLAttributes } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
}

export function Input({ label, helperText, id, className = '', ...rest }: InputProps) {
  return (
    <div className="flex flex-col gap-2">
      {label ? (
        <label htmlFor={id} className="text-[13px] font-medium text-[#5C5E62]">
          {label}
        </label>
      ) : null}
      <input
        id={id}
        className={[
          'h-12 w-full rounded-2xl bg-[#F4F4F4] px-5 text-[15px] text-[#171A20]',
          'border border-transparent focus:border-[#171A20] focus:bg-white focus:outline-none',
          'placeholder:text-[#8E9095] transition-colors duration-150',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      />
      {helperText ? <p className="text-[13px] text-[#5C5E62]">{helperText}</p> : null}
    </div>
  );
}
