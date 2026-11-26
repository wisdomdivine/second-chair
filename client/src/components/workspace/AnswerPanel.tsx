import type { AnswerCard } from '@second-chair/contracts';
import { AnimatePresence, motion } from 'framer-motion';
import { Button, TESLA_EASE } from '../ui';

export interface AnswerPanelProps {
  answer: AnswerCard | null;
  asking: boolean;
  onDismiss?: () => void;
}

export function AnswerPanel({ answer, asking, onDismiss }: AnswerPanelProps) {
  return (
    <div className="rounded-3xl bg-[#F4F4F4] p-6 sm:p-10">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-[18px] font-medium text-[#171A20]">Answer from your notes</h3>
        {answer && onDismiss ? (
          <Button variant="ghost" size="sm" onClick={onDismiss}>
            Clear
          </Button>
        ) : null}
      </div>

      <div className="mt-5 sm:mt-6">
        <AnimatePresence mode="wait">
          {asking ? (
            <motion.p
              key="asking"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: TESLA_EASE }}
              className="text-[15px] leading-relaxed text-[#5C5E62] sm:text-[16px]"
            >
              Reading your recent conversation and searching your Notion notes...
            </motion.p>
          ) : answer ? (
            <motion.div
              key={answer.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.28, ease: TESLA_EASE }}
              className="flex flex-col gap-5"
            >
              <div className="flex flex-col gap-1.5">
                {answer.lines.map((line, idx) => (
                  <p
                    key={`${answer.id}-${idx}`}
                    className="break-words text-[18px] font-medium leading-snug text-[#171A20] sm:text-[20px]"
                  >
                    {line}
                  </p>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-5 text-[14px] text-[#5C5E62]">
                {answer.source?.title ? (
                  answer.source.url ? (
                    <a
                      href={answer.source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="cursor-pointer break-words font-medium text-[#171A20] underline underline-offset-4 hover:text-[#3E6AE1]"
                    >
                      Source: {answer.source.title}
                    </a>
                  ) : (
                    <span>Source: {answer.source.title}</span>
                  )
                ) : (
                  <span>Only answers directly found in your notes are shown.</span>
                )}

                {typeof answer.latencyMs === 'number' && answer.latencyMs > 0 ? (
                  <span>{(answer.latencyMs / 1000).toFixed(1)} seconds</span>
                ) : null}
              </div>
            </motion.div>
          ) : (
            <motion.p
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: TESLA_EASE }}
              className="text-[15px] leading-relaxed text-[#5C5E62]"
            >
              Tap your glasses or press Ask your notes during a conversation. Second Chair answers only from your Notion pages and never guesses.
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
