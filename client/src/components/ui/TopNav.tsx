import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Container } from './Container';
import { LogoMark } from './LogoMark';

export interface TopNavProps {
  rightSlot?: ReactNode;
}

export function TopNav({ rightSlot }: TopNavProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E5E7EB] bg-white">
      <Container>
        <div className="flex h-16 items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex cursor-pointer items-center gap-3 font-display text-[13px] font-semibold tracking-[0.2em] text-[#171A20] uppercase"
          >
            <LogoMark variant="black" size={32} />
            <span>SECOND CHAIR</span>
          </Link>

          {rightSlot ? <div className="flex items-center gap-3">{rightSlot}</div> : null}
        </div>
      </Container>
    </header>
  );
}
