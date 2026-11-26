import type { ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { TESLA_EASE } from './Motion';

export type ButtonVariant = 'primary' | 'dark' | 'secondary' | 'outline' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-[#3E6AE1] text-white hover:bg-[#3457B1] border border-transparent',
  dark: 'bg-[#171A20] text-white hover:bg-[#2B2F36] border border-transparent',
  secondary: 'bg-[#F4F4F4] text-[#171A20] hover:bg-[#E8E9EC] border border-transparent',
  outline: 'bg-transparent text-[#171A20] hover:bg-[#F4F4F4] border border-[#171A20]',
  ghost: 'bg-transparent text-[#5C5E62] hover:text-[#171A20] border border-transparent',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-9 px-4 text-[13px]',
  md: 'h-11 px-6 text-[14px]',
  lg: 'h-12 px-7 text-[14px]',
};

export function Button({
  variant = 'dark',
  size = 'md',
  fullWidth = false,
  className = '',
  disabled,
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <motion.button
      type={type}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.98 }}
      transition={{ duration: 0.14, ease: TESLA_EASE }}
      className={[
        'inline-flex items-center justify-center gap-2 rounded-full font-medium tracking-[0.01em] transition-colors duration-150',
        'cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#171A20] focus-visible:ring-offset-2',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth ? 'w-full' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {children}
    </motion.button>
  );
}
