import { useEffect } from 'react';
import { Container, DetailRow, PageTransition, Reveal, Section } from '../components/ui';
import { ConnectionsPanel } from '../components/workspace/ConnectionsPanel';
import { useMeeting } from '../context/MeetingContext';

function formatTimestamp(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function ConnectionsPage() {
  const {
    status,
    session,
    recentSessions,
    glassesConnected,
    reloadingNotes,
    handleReloadNotes,
    handleStartPairing,
    refreshHistory,
  } = useMeeting();

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  return (
    <PageTransition>
      <Section tone="white" compact>
        <Container>
          <ConnectionsPanel
            status={status}
            session={session}
            glassesConnected={glassesConnected}
            reloadingNotes={reloadingNotes}
            onReloadNotes={() => void handleReloadNotes()}
            onStartPairing={() => void handleStartPairing()}
          />
        </Container>
      </Section>

      <Section tone="white" bordered compact>
        <Container>
          <Reveal>
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-2">
                <h2 className="text-[24px] font-medium text-[#171A20] sm:text-[28px]">
                  Recent meetings
                </h2>
                <p className="text-[15px] text-[#5C5E62]">
                  Metadata only. Audio and transcripts are never stored.
                </p>
              </div>

              {recentSessions.length === 0 ? (
                <div className="rounded-2xl border border-[#E5E7EB] p-6 sm:p-8">
                  <p className="text-[15px] text-[#5C5E62]">
                    No past meetings recorded yet.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col">
                  {recentSessions.slice(0, 6).map((item) => (
                    <DetailRow
                      key={item.id}
                      label={formatTimestamp(item.startedAt) || 'Meeting session'}
                      description={`${item.capturedCount} ${item.capturedCount === 1 ? 'promise' : 'promises'} caught`}
                      value={
                        item.status === 'finalized'
                          ? 'Completed'
                          : item.status === 'listening'
                            ? 'Listening'
                            : item.status === 'reviewing'
                              ? 'In review'
                              : 'Ready'
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          </Reveal>
        </Container>
      </Section>
    </PageTransition>
  );
}
