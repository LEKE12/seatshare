'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { IconChat, IconPlus, IconSearch, IconTicket, IconUser } from '@/components/ui';
import { activeTab, navMode, TABS, type TabKey } from './nav-model';

const ICONS: Record<TabKey, typeof IconSearch> = {
  find: IconSearch,
  offer: IconPlus,
  trips: IconTicket,
  messages: IconChat,
  profile: IconUser,
};

export function BottomNav({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();
  if (navMode(pathname, signedIn) !== 'full') return null;
  const current = activeTab(pathname);
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="mx-auto flex max-w-md">
        {TABS.map((t) => {
          const Icon = ICONS[t.key];
          const on = current === t.key;
          return (
            <li key={t.key} className="min-w-0 flex-1">
              <Link
                href={t.href}
                aria-current={on ? 'page' : undefined}
                className={`flex flex-col items-center gap-0.5 px-1 py-2 text-[11px] ${on ? 'font-semibold text-brand' : 'text-muted'}`}
              >
                <Icon className="h-5 w-5" />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Reserves room under the content so the fixed bottom nav never covers it. */
export function ShellBody({ signedIn, children }: { signedIn: boolean; children: React.ReactNode }) {
  const full = navMode(usePathname(), signedIn) === 'full';
  return <div className={`flex flex-1 flex-col${full ? ' pb-24 md:pb-0' : ''}`}>{children}</div>;
}
