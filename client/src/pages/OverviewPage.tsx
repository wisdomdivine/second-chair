import { useNavigate } from 'react-router-dom';
import { Glasses3DViewer } from '../components/glasses3d/Glasses3DViewer';
import { Button, Container, MetricRow, PageTransition, Reveal, Section } from '../components/ui';
import { useMeeting } from '../context/MeetingContext';

export function OverviewPage() {
  const navigate = useNavigate();
  const {
    formattedLens,
    elapsedLabel,
    commitments,
    audioLevel,
    screen,
    viewMode,
    setViewMode,
    session,
    handleStartMeeting,
    handleGlassesAction,
  } = useMeeting();

  const isListening = screen === 'LISTENING' || screen === 'ANSWER';

  const onLaunchMeeting = async () => {
    if (!isListening) {
      await handleStartMeeting();
    }
    navigate('/meeting');
  };

  return (
    <PageTransition>
      <Section tone="white" compact>
        <Container>
          <div className="flex flex-col gap-8 sm:gap-10">
            <div className="max-w-[680px]">
              <h1 className="text-[32px] font-medium leading-[1.12] tracking-[-0.025em] text-[#171A20] sm:text-[44px] lg:text-[50px]">
                Quiet meeting intelligence on your lenses.
              </h1>
              <p className="mt-4 text-[16px] leading-relaxed text-[#5C5E62] sm:mt-5 sm:text-[17px]">
                Tap once during any meeting to pull an answer straight from your Notion notes. When the conversation ends, approve every promise with a tap to save Notion tasks and draft a follow up email in Gmail.
              </p>

              <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
                <Button variant="primary" size="lg" onClick={() => void onLaunchMeeting()}>
                  {isListening ? 'Return to live meeting' : 'Start meeting'}
                </Button>
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => navigate('/connections')}
                >
                  Manage connections
                </Button>
              </div>
            </div>

            <Reveal delay={0.08}>
              <Glasses3DViewer
                hud={{
                  screen: formattedLens.screen,
                  headline: formattedLens.headline,
                  lines: formattedLens.lines,
                  footer: formattedLens.footer,
                  elapsedLabel,
                  capturedCount: commitments.length,
                  audioLevel,
                }}
                isListening={isListening}
                audioLevel={audioLevel}
                viewMode={viewMode}
                onToggleViewMode={setViewMode}
                onSimulateTap={() => handleGlassesAction('tap')}
                onSimulateSwipe={() => handleGlassesAction('swipe_down')}
              />
            </Reveal>

            <Reveal delay={0.14}>
              <MetricRow
                items={[
                  { value: elapsedLabel, label: 'Meeting time' },
                  { value: String(commitments.length), label: 'Promises caught' },
                  {
                    value: String(session?.notesIndexedCount ?? 0),
                    label: 'Notion pages ready',
                  },
                  {
                    value: session?.gmailConnected ? 'Connected' : 'Optional',
                    label: 'Gmail drafts',
                  },
                ]}
              />
            </Reveal>
          </div>
        </Container>
      </Section>

      <Section tone="white" bordered compact>
        <Container>
          <Reveal>
            <div className="grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-10">
              <div className="flex flex-col gap-2">
                <h2 className="text-[19px] font-medium text-[#171A20]">Answer at a glance</h2>
                <p className="text-[15px] leading-relaxed text-[#5C5E62]">
                  Tap the glasses frame whenever someone asks a question. Up to three short lines appear with the exact Notion page title.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <h2 className="text-[19px] font-medium text-[#171A20]">Catch every promise</h2>
                <p className="text-[15px] leading-relaxed text-[#5C5E62]">
                  Commitments spoken aloud are gathered quietly in the background while your display stays calm and uncluttered.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <h2 className="text-[19px] font-medium text-[#171A20]">Approve before anything acts</h2>
                <p className="text-[15px] leading-relaxed text-[#5C5E62]">
                  Tap to save a task to Notion, swipe to skip. Follow up emails land strictly in Gmail drafts and are never sent automatically.
                </p>
              </div>
            </div>
          </Reveal>
        </Container>
      </Section>
    </PageTransition>
  );
}
