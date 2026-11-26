import { useNavigate } from 'react-router-dom';
import { Button, Container, PageTransition, Section } from '../components/ui';
import { ReviewQueue } from '../components/workspace/ReviewQueue';
import { useMeeting } from '../context/MeetingContext';

export function PromisesPage() {
  const navigate = useNavigate();
  const {
    screen,
    commitments,
    reviewIndex,
    finalizing,
    finalizeResult,
    handleDecide,
    handleFinalize,
    initFreshSession,
  } = useMeeting();

  const onStartNext = async () => {
    await initFreshSession();
    navigate('/meeting');
  };

  return (
    <PageTransition>
      <Section tone="white" compact>
        <Container>
          <div className="flex flex-col gap-10">
            <ReviewQueue
              screen={screen}
              commitments={commitments}
              reviewIndex={reviewIndex}
              finalizing={finalizing}
              finalizeResult={finalizeResult}
              onDecide={(id, decision) => void handleDecide(id, decision)}
              onFinalize={() => void handleFinalize()}
              onStartNewMeeting={() => void onStartNext()}
            />

            {screen !== 'DONE' ? (
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button variant="secondary" size="md" onClick={() => navigate('/meeting')}>
                  Back to live meeting
                </Button>
              </div>
            ) : null}
          </div>
        </Container>
      </Section>
    </PageTransition>
  );
}
