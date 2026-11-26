import { useEffect, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { TESLA_EASE } from './Motion';

export interface ModalProps {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({ open, title, description, onClose, children }: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-heading"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: TESLA_EASE }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#171A20]/45 p-4 sm:p-6"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.26, ease: TESLA_EASE }}
            className="max-h-[90vh] w-full max-w-[460px] overflow-y-auto rounded-3xl border border-[#E5E7EB] bg-white p-6 sm:p-10"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-2">
                <h2 id="modal-heading" className="text-[20px] font-medium text-[#171A20] sm:text-[22px]">
                  {title}
                </h2>
                {description ? (
                  <p className="text-[14px] leading-relaxed text-[#5C5E62]">{description}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="cursor-pointer rounded-full px-3 py-1.5 text-[13px] font-medium text-[#5C5E62] hover:bg-[#F4F4F4] hover:text-[#171A20]"
              >
                Close
              </button>
            </div>
            <div className="mt-7 sm:mt-8">{children}</div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
