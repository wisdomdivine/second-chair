import { NavLink, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import {
  CheckListIcon,
  Home01Icon,
  Link01Icon,
  Mic01Icon,
  SmartPhone01Icon,
} from '@hugeicons/core-free-icons';
import { TESLA_EASE } from './Motion';

export interface DockItem {
  label: string;
  to: string;
  icon: IconSvgElement;
}

export const DEFAULT_DOCK_ITEMS: DockItem[] = [
  { label: 'Overview', to: '/', icon: Home01Icon },
  { label: 'Meeting', to: '/meeting', icon: Mic01Icon },
  { label: 'Promises', to: '/promises', icon: CheckListIcon },
  { label: 'Connections', to: '/connections', icon: Link01Icon },
  { label: 'Pair', to: '/pair', icon: SmartPhone01Icon },
];

export interface BottomDockProps {
  items?: DockItem[];
}

export function BottomDock({ items = DEFAULT_DOCK_ITEMS }: BottomDockProps) {
  const location = useLocation();

  return (
    <motion.nav
      aria-label="Primary navigation"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: TESLA_EASE }}
      className="fixed bottom-6 left-1/2 z-40 w-max max-w-[calc(100vw-24px)] -translate-x-1/2 sm:bottom-8"
    >
      <div className="flex items-center gap-1 rounded-full border border-[#E5E7EB] bg-white p-1.5 sm:gap-1.5 sm:p-2">
        {items.map((item) => {
          const isActive =
            item.to === '/'
              ? location.pathname === '/'
              : location.pathname.startsWith(item.to);

          return (
            <NavLink
              key={item.to}
              to={item.to}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={[
                'relative inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition-colors duration-150 sm:px-4',
                isActive
                  ? 'text-white'
                  : 'text-[#5C5E62] hover:bg-[#F4F4F4] hover:text-[#171A20]',
              ].join(' ')}
            >
              {isActive ? (
                <motion.span
                  layoutId="bottom-dock-active"
                  transition={{ duration: 0.26, ease: TESLA_EASE }}
                  className="absolute inset-0 rounded-full bg-[#171A20]"
                />
              ) : null}
              <span className="relative z-10 inline-flex items-center gap-2">
                <HugeiconsIcon icon={item.icon} size={18} strokeWidth={1.75} />
                <span className={isActive ? 'inline sm:inline' : 'hidden sm:inline'}>
                  {item.label}
                </span>
              </span>
            </NavLink>
          );
        })}
      </div>
    </motion.nav>
  );
}
