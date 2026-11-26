import { useNavigate } from 'react-router-dom';
import { Glasses3DViewer } from '../components/glasses3d/Glasses3DViewer';
import { Container, MetricRow, PageTransition, Reveal, Section } from '../components/ui';
import { AnswerPanel } from '../components/workspace/AnswerPanel';
import { LiveMeetingPanel } from '../components/workspace/LiveMeetingPanel';
import { useMeeting } from '../context/MeetingContext';

export function MeetingPage() {
  const navigate = useNavigate();
  const {
    formattedLens,
    elapsedLabel,
    commitments,
    audioLevel,
    screen,
    viewMode,
    setViewMode,
    micActive,
    glassesConnected,
    asking,
    transcript,
    answer,
    session,
    handleStartMeeting,
    handleEndMeeting,
    handleAskNotes,
    handleClearAnswer,
    handleToggleBrowserMic,
    handleSubmitSpokenText,
    handleGlassesAction,
  } = useMeeting();

  const onEndAndReview = async () => {
    await handleEndMeeting();
    navigate('/promises');
  };

  return (
    <PageTransition>
      <Section tone="white" compact>
        <Container>
          <div className="flex flex-col gap-8 sm:gap-10">
            <div className="flex flex-col gap-2">
              <h1 className="text-[28px] font-medium text-[#171A20] sm:text-[36px]">
                Live meeting
              </h1>
              <p className="text-[15px] leading-relaxed text-[#5C5E62] sm:text-[16px]">
                Start listening, tap to search your Notion notes, and finish when you are ready to review every caught promise.
              </p>
            </div>

            <MetricRow
              items={[
                { value: elapsedLabel, label: 'Meeting time' },
                { value: String(commitments.length), label: 'Promises caught' },
                {
                  value: String(session?.notesIndexedCount ?? 0),
                  label: 'Notion pages ready',
                },
                {
                  value: micActive ? 'Active' : 'Standby',
                  label: 'Microphone',
                },
              ]}
            />

            <Reveal>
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
                isListening={screen === 'LISTENING' || screen === 'ANSWER'}
                audioLevel={audioLevel}
                viewMode={viewMode}
                onToggleViewMode={setViewMode}
                onSimulateTap={() => handleGlassesAction('tap')}
                onSimulateSwipe={() => {
                  if (screen === 'LISTENING') {
                    void onEndAndReview();
                  } else {
                    handleGlassesAction('swipe_down');
                  }
                }}
              />
            </Reveal>

            <Reveal delay={0.06}>
              <LiveMeetingPanel
                screen={screen}
                micActive={micActive}
                glassesConnected={glassesConnected}
                asking={asking}
                transcript={transcript}
                onStartMeeting={() => void handleStartMeeting()}
                onEndMeeting={() => void onEndAndReview()}
                onAskNotes={(query) => void handleAskNotes(query)}
                onToggleBrowserMic={() => void handleToggleBrowserMic()}
                onSubmitSpokenText={handleSubmitSpokenText}
              />
            </Reveal>

            <Reveal delay={0.1}>
              <AnswerPanel
                answer={answer}
                asking={asking}
                onDismiss={handleClearAnswer}
              />
            </Reveal>
          </div>
        </Container>
      </Section>
    </PageTransition>
  );
}
