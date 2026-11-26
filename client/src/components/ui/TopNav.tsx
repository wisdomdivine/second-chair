import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { HugeiconsIcon } from '@hugeicons/react';
import { Cancel01Icon, Menu01Icon } from '@hugeicons/core-free-icons';
import { DEFAULT_DOCK_ITEMS, type DockItem } from './BottomDock';
import { Container } from './Container';
import { LogoMark } from './LogoMark';
import { TESLA_EASE } from './Motion';

export interface TopNavProps {
  rightSlot?: ReactNode;
  mobileItems?: DockItem[];
}

export function TopNav({ rightSlot, mobileItems = DEFAULT_DOCK_ITEMS }: TopNavProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();

  return (
    <header className="sticky top-0 z-30 border-b border-[#E5E7EB] bg-white">
      <Container>
        <div className="flex h-16 items-center justify-between gap-4">
          <Link
            to="/"
            onClick={() => setMenuOpen(false)}
            className="inline-flex cursor-pointer items-center gap-3 font-display text-[13px] font-semibold tracking-[0.2em] text-[#171A20] uppercase"
          >
            <LogoMark variant="black" size={32} />
            <span>SECOND CHAIR</span>
          </Link>

          <div className="flex items-center gap-3">
            {rightSlot ? <div className="hidden sm:block">{rightSlot}</div> : null}

            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-[#F4F4F4] text-[#171A20] transition-colors hover:bg-[#E8E9EC] md:hidden"
            >
              <HugeiconsIcon
                icon={menuOpen ? Cancel01Icon : Menu01Icon}
                size={18}
                strokeWidth={1.75}
              />
            </button>
          </div>
        </div>
      </Container>

      <AnimatePresence>
        {menuOpen ? (
          <motion.nav
            aria-label="Mobile navigation"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: TESLA_EASE }}
            className="overflow-hidden border-t border-[#E5E7EB] bg-white md:hidden"
          >
            <Container className="py-4">
              <div className="flex flex-col gap-1.5">
                {mobileItems.map((item) => {
                  const isActive =
                    item.to === '/'
                      ? location.pathname === '/'
                      : location.pathname.startsWith(item.to);

                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setMenuOpen(false)}
                      className={[
                        'inline-flex cursor-pointer items-center gap-3 rounded-2xl px-4 py-3 text-[15px] font-medium transition-colors',
                        isActive
                          ? 'bg-[#171A20] text-white'
                          : 'text-[#5C5E62] hover:bg-[#F4F4F4] hover:text-[#171A20]',
                      ].join(' ')}
                    >
                      <HugeiconsIcon icon={item.icon} size={18} strokeWidth={1.75} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
                {rightSlot ? (
                  <div className="mt-2 border-t border-[#E5E7EB] px-4 pt-3 text-[13px] text-[#5C5E62]">
                    {rightSlot}
                  </div>
                ) : null}
              </div>
            </Container>
          </motion.nav>
        ) : null}
      </AnimatePresence>
    </header>
  );
}
