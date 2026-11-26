import { useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMeeting } from '../../context/MeetingContext';
import { BottomDock, Container, LogoMark, Notice, TopNav } from '../ui';
import { PairingModal } from '../workspace/PairingModal';

export function AppLayout() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  const {
    glassesConnected,
    notice,
    clearNotice,
    pairingOpen,
    setPairingOpen,
    pairingData,
    session,
    screen,
    handleGlassesAction,
  } = useMeeting();

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#171A20]">
      <TopNav
        rightSlot={
          <span className="text-[13px] font-medium text-[#5C5E62]">
            {glassesConnected ? 'Glasses linked' : 'Companion view'}
          </span>
        }
      />

      <AnimatePresence>
        {notice ? (
          <Container className="pt-6">
            <Notice message={notice.text} tone={notice.tone} onDismiss={clearNotice} />
          </Container>
        ) : null}
      </AnimatePresence>

      <main className="flex-1 pb-12 sm:pb-16">
        <Outlet />
      </main>

      <footer className="border-t border-[#E5E7EB] pt-10 pb-16 sm:pt-12 md:pb-36">
        <Container>
          <div className="flex flex-col justify-between gap-4 text-[13px] text-[#5C5E62] sm:flex-row sm:items-center">
            <span className="inline-flex items-center gap-2.5 text-[#171A20]">
              <LogoMark variant="black" size={24} />
              <span>Second Chair for Even Realities G2</span>
            </span>
            <span>Audio stays in memory. Emails are saved as drafts only.</span>
          </div>
        </Container>
      </footer>

      <BottomDock />

      <PairingModal
        open={pairingOpen}
        pairing={pairingData}
        linkedEmail={session?.gmailEmail}
        onClose={() => {
          setPairingOpen(false);
          if (screen === 'PAIR') {
            handleGlassesAction('tap');
          }
        }}
        onOpenPairPage={(code) => {
          setPairingOpen(false);
          navigate(`/pair?code=${encodeURIComponent(code)}`);
        }}
      />
    </div>
  );
}
