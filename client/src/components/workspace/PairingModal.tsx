import type { PairStartResponse } from '@second-chair/contracts';
import { Button, Modal } from '../ui';

export interface PairingModalProps {
  open: boolean;
  pairing: PairStartResponse | null;
  linkedEmail?: string;
  onClose: () => void;
  onOpenPairPage: (code: string) => void;
}

export function PairingModal({
  open,
  pairing,
  linkedEmail,
  onClose,
  onOpenPairPage,
}: PairingModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Connect Gmail"
      description="Open the pairing page on your phone, sign in with Google, and enter this code."
    >
      {linkedEmail ? (
        <div className="flex flex-col gap-6">
          <p className="text-[16px] text-[#171A20]">
            Connected to {linkedEmail}. Follow up drafts will appear in your Gmail drafts folder.
          </p>
          <Button variant="dark" fullWidth onClick={onClose}>
            Done
          </Button>
        </div>
      ) : pairing ? (
        <div className="flex flex-col gap-8">
          <div className="rounded-2xl bg-[#F4F4F4] py-7 text-center sm:py-8">
            <span className="font-display text-[28px] font-medium tracking-[0.2em] text-[#171A20] sm:text-[36px] sm:tracking-[0.28em]">
              {pairing.code}
            </span>
          </div>

          <p className="text-[14px] leading-relaxed text-[#5C5E62]">
            Second Chair requests permission to create drafts only. It can never send an email on your behalf.
          </p>

          <div className="flex flex-col gap-3">
            <Button
              variant="primary"
              fullWidth
              onClick={() => onOpenPairPage(pairing.code)}
            >
              Open pairing page now
            </Button>
            <Button variant="secondary" fullWidth onClick={onClose}>
              Continue without Gmail
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-[15px] text-[#5C5E62]">Generating your pairing code...</p>
      )}
    </Modal>
  );
}
