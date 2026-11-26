import { motion } from 'framer-motion';
import { TESLA_EASE } from './Motion';

export interface NoticeProps {
  message: string;
  tone?: 'neutral' | 'error';
  onDismiss?: () => void;
}

export function Notice({ message, tone = 'neutral', onDismiss }: NoticeProps) {
  return (
    <motion.div
      role={tone === 'error' ? 'alert' : 'status'}
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.22, ease: TESLA_EASE }}
      className={[
        'flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4 text-[14px] sm:px-6',
        tone === 'error' ? 'bg-[#FDF2F2] text-[#9B1C1C]' : 'bg-[#F4F4F4] text-[#171A20]',
      ].join(' ')}
    >
      <span className="leading-relaxed">{message}</span>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="cursor-pointer text-[13px] font-medium underline underline-offset-4 opacity-80 hover:opacity-100"
        >
          Dismiss
        </button>
      ) : null}
    </motion.div>
  );
}
