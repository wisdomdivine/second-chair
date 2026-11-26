import type { Commitment, FinalizeResult, GlassesScreen } from '@second-chair/contracts';
import { AnimatePresence, motion } from 'framer-motion';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowUpRight01Icon } from '@hugeicons/core-free-icons';
import { Button, DetailRow, TESLA_EASE } from '../ui';

export interface ReviewQueueProps {
  screen: GlassesScreen;
  commitments: Commitment[];
  reviewIndex: number;
  finalizing: boolean;
  finalizeResult: FinalizeResult | null;
  onDecide: (commitmentId: string, decision: 'approve' | 'skip') => void;
  onFinalize: () => void;
  onStartNewMeeting: () => void;
}

export function ReviewQueue({
  screen,
  commitments,
  reviewIndex,
  finalizing,
  finalizeResult,
  onDecide,
  onFinalize,
  onStartNewMeeting,
}: ReviewQueueProps) {
  const pendingCommitments = commitments.filter((item) => item.status === 'pending');
  const current = pendingCommitments[0] ?? commitments[reviewIndex] ?? null;

  if (screen === 'DONE' && finalizeResult) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: TESLA_EASE }}
        className="flex flex-col gap-8 sm:gap-10"
      >
        <div className="flex flex-col gap-3">
          <h1 className="text-[28px] font-medium text-[#171A20] sm:text-[34px]">
            Meeting complete
          </h1>
          <p className="text-[15px] leading-relaxed text-[#5C5E62] sm:text-[16px]">
            Nothing has been sent. Review your saved tasks and email draft whenever you are ready.
          </p>
        </div>

        <div className="flex flex-col">
          <DetailRow
            label="Notion tasks created"
            value={`${finalizeResult.notionTasks.length}`}
            description="Only items you approved were added to your Notion tasks database."
          />

          {finalizeResult.notionTasks.map((task) => (
            <DetailRow
              key={task.commitmentId}
              label={task.title}
              value={
                <a
                  href={task.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#3E6AE1] hover:underline"
                >
                  Open in Notion
                  <HugeiconsIcon icon={ArrowUpRight01Icon} size={15} strokeWidth={1.6} />
                </a>
              }
            />
          ))}

          <DetailRow
            label="Follow up email draft"
            value={
              finalizeResult.gmailDraftUrl ? (
                <a
                  href={finalizeResult.gmailDraftUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#3E6AE1] hover:underline"
                >
                  Open Gmail drafts
                  <HugeiconsIcon icon={ArrowUpRight01Icon} size={15} strokeWidth={1.6} />
                </a>
              ) : (
                'Not saved to Gmail'
              )
            }
            description="Second Chair creates drafts only and never sends messages automatically."
          />
        </div>

        {finalizeResult.gmailDraftPreview ? (
          <div className="rounded-3xl bg-[#F4F4F4] p-6 sm:p-8">
            <p className="text-[14px] font-medium text-[#171A20]">
              {finalizeResult.gmailDraftPreview.subject}
            </p>
            <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed text-[#5C5E62]">
              {finalizeResult.gmailDraftPreview.body}
            </p>
          </div>
        ) : null}

        {finalizeResult.warnings && finalizeResult.warnings.length > 0 ? (
          <div className="flex flex-col gap-2">
            {finalizeResult.warnings.map((warning) => (
              <p key={warning} className="text-[14px] text-[#5C5E62]">
                {warning}
              </p>
            ))}
          </div>
        ) : null}

        <div>
          <Button variant="dark" size="lg" className="w-full sm:w-auto" onClick={onStartNewMeeting}>
            Prepare next meeting
          </Button>
        </div>
      </motion.div>
    );
  }

  return (
    <div className="flex flex-col gap-8 sm:gap-10">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] font-medium text-[#171A20] sm:text-[36px]">
          Promises caught
        </h1>
        <p className="text-[15px] leading-relaxed text-[#5C5E62] sm:text-[16px]">
          Approve each item you want saved to Notion and added to your follow up draft. Skip anything else.
        </p>
      </div>

      <AnimatePresence mode="wait">
        {screen === 'REVIEW' && current && current.status === 'pending' ? (
          <motion.div
            key={current.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25, ease: TESLA_EASE }}
            className="rounded-3xl bg-[#F4F4F4] p-6 sm:p-10"
          >
            <div className="flex flex-col gap-3">
              <p className="break-words text-[20px] font-medium text-[#171A20] sm:text-[22px]">
                {current.text}
              </p>
              <p className="text-[14px] text-[#5C5E62]">
                Owner: {current.owner}
                {current.due ? `   Due: ${current.due}` : ''}
              </p>
              <p className="mt-2 break-words text-[14px] leading-relaxed text-[#5C5E62]">
                Heard: "{current.evidence}"
              </p>
            </div>

            <div className="mt-7 flex flex-col gap-3 sm:mt-8 sm:flex-row sm:items-center sm:gap-4">
              <Button
                variant="primary"
                size="md"
                className="w-full sm:w-auto"
                onClick={() => onDecide(current.id, 'approve')}
              >
                Save to Notion
              </Button>
              <Button
                variant="outline"
                size="md"
                className="w-full sm:w-auto"
                onClick={() => onDecide(current.id, 'skip')}
              >
                Skip item
              </Button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {commitments.length === 0 ? (
        <div className="rounded-2xl border border-[#E5E7EB] p-6 sm:p-8">
          <p className="text-[15px] leading-relaxed text-[#5C5E62]">
            No promises have been caught yet. When someone commits to sending a file, booking a call, or following up, it appears here automatically.
          </p>
        </div>
      ) : (
        <div className="flex flex-col">
          {commitments.map((item) => (
            <DetailRow
              key={item.id}
              label={item.text}
              description={`Owner: ${item.owner}${item.due ? `   Due: ${item.due}` : ''}`}
              value={
                item.status === 'approved'
                  ? 'Approved'
                  : item.status === 'created'
                    ? 'Saved to Notion'
                    : item.status === 'skipped'
                      ? 'Skipped'
                      : 'Waiting for review'
              }
              action={
                item.status === 'pending' ? (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="dark"
                      size="sm"
                      onClick={() => onDecide(item.id, 'approve')}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onDecide(item.id, 'skip')}
                    >
                      Skip
                    </Button>
                  </div>
                ) : null
              }
            />
          ))}
        </div>
      )}

      {screen === 'REVIEW' && pendingCommitments.length === 0 ? (
        <div>
          <Button
            variant="primary"
            size="lg"
            className="w-full sm:w-auto"
            onClick={onFinalize}
            disabled={finalizing}
          >
            {finalizing ? 'Saving tasks and draft...' : 'Finish and save approved items'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
