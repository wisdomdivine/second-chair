import type { ReactNode } from 'react';
import { motion } from 'framer-motion';

export const TESLA_EASE = [0.22, 1, 0.36, 1] as const;

export interface PageTransitionProps {
  children: ReactNode;
  className?: string;
}

export function PageTransition({ children, className = '' }: PageTransitionProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.32, ease: TESLA_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export interface RevealProps {
  children: ReactNode;
  delay?: number;
  className?: string;
}

export function Reveal({ children, delay = 0, className = '' }: RevealProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.42, delay, ease: TESLA_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
