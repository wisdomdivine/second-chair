import { useState, type FormEvent } from 'react';
import type { GlassesScreen, TranscriptChunk } from '@second-chair/contracts';
import { HugeiconsIcon } from '@hugeicons/react';
import { Mic01Icon, MicOff01Icon, Search01Icon } from '@hugeicons/core-free-icons';
import { Button, Input } from '../ui';

export interface LiveMeetingPanelProps {
  screen: GlassesScreen;
  micActive: boolean;
  glassesConnected: boolean;
  asking: boolean;
  transcript: TranscriptChunk[];
  onStartMeeting: () => void;
  onEndMeeting: () => void;
  onAskNotes: (explicitQuery?: string) => void;
  onToggleBrowserMic: () => void;
  onSubmitSpokenText: (text: string) => Promise<void>;
}

export function LiveMeetingPanel({
  screen,
  micActive,
  glassesConnected,
  asking,
  transcript,
  onStartMeeting,
  onEndMeeting,
  onAskNotes,
  onToggleBrowserMic,
  onSubmitSpokenText,
}: LiveMeetingPanelProps) {
  const [questionText, setQuestionText] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submittingNote, setSubmittingNote] = useState(false);

  const isListening = screen === 'LISTENING' || screen === 'ANSWER';

  const handleAskSubmit = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = questionText.trim();
    onAskNotes(cleaned || undefined);
    setQuestionText('');
  };

  const handleSpokenSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = noteInput.trim();
    if (!cleaned || submittingNote) return;
    setSubmittingNote(true);
    try {
      await onSubmitSpokenText(cleaned);
      setNoteInput('');
    } finally {
      setSubmittingNote(false);
    }
  };

  return (
    <div className="flex flex-col gap-8 sm:gap-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
        {!isListening ? (
          <Button variant="primary" size="lg" className="w-full sm:w-auto" onClick={onStartMeeting}>
            Start meeting
          </Button>
        ) : (
          <>
            <Button
              variant="primary"
              size="lg"
              className="w-full sm:w-auto"
              onClick={() => onAskNotes()}
              disabled={asking}
            >
              <HugeiconsIcon icon={Search01Icon} size={18} strokeWidth={1.6} />
              {asking ? 'Searching notes...' : 'Ask your notes'}
            </Button>

            <Button variant="dark" size="lg" className="w-full sm:w-auto" onClick={onEndMeeting}>
              End meeting
            </Button>

            <Button
              variant="secondary"
              size="lg"
              className="w-full sm:w-auto"
              onClick={onToggleBrowserMic}
            >
              <HugeiconsIcon
                icon={micActive ? Mic01Icon : MicOff01Icon}
                size={18}
                strokeWidth={1.6}
              />
              {micActive
                ? 'Stop microphone'
                : glassesConnected
                  ? 'Use computer mic'
                  : 'Turn on microphone'}
            </Button>
          </>
        )}
      </div>

      {isListening ? (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-10">
          <form onSubmit={handleAskSubmit} className="flex flex-col gap-4">
            <Input
              id="ask-notes-input"
              label="Ask a specific question from your Notion notes"
              placeholder="What is our Q3 enterprise price?"
              value={questionText}
              onChange={(event) => setQuestionText(event.target.value)}
            />
            <div>
              <Button type="submit" variant="outline" size="md" className="w-full sm:w-auto" disabled={asking}>
                Search notes
              </Button>
            </div>
          </form>

          <form onSubmit={handleSpokenSubmit} className="flex flex-col gap-4">
            <Input
              id="live-line-input"
              label="Add a spoken line when not using a microphone"
              placeholder="I will send the updated deck to Amara on Friday"
              value={noteInput}
              onChange={(event) => setNoteInput(event.target.value)}
            />
            <div>
              <Button
                type="submit"
                variant="secondary"
                size="md"
                className="w-full sm:w-auto"
                disabled={submittingNote || !noteInput.trim()}
              >
                {submittingNote ? 'Adding...' : 'Add to meeting stream'}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 sm:gap-4">
        <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-center sm:gap-4">
          <h3 className="text-[18px] font-medium text-[#171A20]">Live conversation</h3>
          <span className="text-[13px] text-[#5C5E62]">
            Kept only in memory and erased when the meeting finishes
          </span>
        </div>

        <div className="min-h-[140px] rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6">
          {transcript.length === 0 ? (
            <p className="text-[15px] leading-relaxed text-[#8E9095]">
              {isListening
                ? 'Listening now. Spoken words appear here as your meeting unfolds.'
                : 'Start a meeting to begin listening through your glasses or microphone.'}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {transcript.slice(-8).map((chunk) => (
                <p key={chunk.id} className="text-[15px] leading-relaxed text-[#171A20]">
                  {chunk.text}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
