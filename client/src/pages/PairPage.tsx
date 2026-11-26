import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BottomDock, Button, Container, Input, LogoMark, Notice, PageTransition } from '../components/ui';
import { getGoogleAuthStartUrl } from '../lib/api';

export function PairPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialCode = searchParams.get('code') ?? '';
  const linked = searchParams.get('linked') === '1';
  const linkedEmail = searchParams.get('email') ?? undefined;
  const initialError = searchParams.get('error') ?? '';

  const [code, setCode] = useState(initialCode.toUpperCase());
  const [error, setError] = useState(initialError);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (cleaned.length < 4) {
      setError('Enter the six character code shown on your glasses.');
      return;
    }
    setError('');
    window.location.href = getGoogleAuthStartUrl(cleaned);
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#171A20]">
      <header className="border-b border-[#E5E7EB]">
        <Container narrow>
          <div className="flex h-16 items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex cursor-pointer items-center gap-3 font-display text-[13px] font-semibold tracking-[0.2em] text-[#171A20] uppercase"
            >
              <LogoMark variant="black" size={32} />
              <span>SECOND CHAIR</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="cursor-pointer rounded-full px-4 py-2 text-[14px] font-medium text-[#5C5E62] hover:bg-[#F4F4F4] hover:text-[#171A20]"
            >
              Back to overview
            </button>
          </div>
        </Container>
      </header>

      <main className="flex flex-1 items-center pt-12 pb-32 sm:pt-16 sm:pb-36">
        <Container narrow>
          <PageTransition>
            <div className="mx-auto max-w-[440px]">
              {linked ? (
                <div className="flex flex-col gap-6">
                  <h1 className="text-[28px] font-medium text-[#171A20] sm:text-[32px]">
                    Gmail connected
                  </h1>
                  <p className="text-[16px] leading-relaxed text-[#5C5E62]">
                    {linkedEmail
                      ? `Your glasses are now linked to ${linkedEmail}.`
                      : 'Your glasses are now linked to your Gmail account.'}{' '}
                    You can close this page and return to your meeting.
                  </p>
                  <div className="pt-2">
                    <Button variant="dark" size="lg" fullWidth onClick={() => navigate('/')}>
                      Return to Second Chair
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="flex flex-col gap-7 sm:gap-8">
                  <div className="flex flex-col gap-3">
                    <h1 className="text-[28px] font-medium text-[#171A20] sm:text-[32px]">
                      Connect Gmail to your glasses
                    </h1>
                    <p className="text-[15px] leading-relaxed text-[#5C5E62] sm:text-[16px]">
                      Enter the six character code shown on your Even G2 display. Second Chair saves follow up drafts only and never sends email automatically.
                    </p>
                  </div>

                  {error ? (
                    <Notice message={error} tone="error" onDismiss={() => setError('')} />
                  ) : null}

                  <Input
                    id="pairing-code"
                    label="Glasses code"
                    placeholder="A7K4M9"
                    maxLength={8}
                    value={code}
                    onChange={(event) => setCode(event.target.value.toUpperCase())}
                    className="text-center font-display text-[22px] tracking-[0.22em] uppercase"
                    autoComplete="off"
                  />

                  <Button type="submit" variant="primary" size="lg" fullWidth>
                    Continue with Google
                  </Button>
                </form>
              )}
            </div>
          </PageTransition>
        </Container>
      </main>

      <BottomDock />
    </div>
  );
}
