'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Avatar } from '@/components/ui';
import { activeTab, navMode, TABS } from './nav-model';

/** Right side of the app bar: inline tabs on md+, then the avatar or the log-in link. */
export function BarActions({ signedIn, name }: { signedIn: boolean; name: string }) {
  const pathname = usePathname();
  const current = activeTab(pathname);
  const full = navMode(pathname, signedIn) === 'full';
  return (
    <div className="flex items-center gap-4">
      {full && (
        <nav aria-label="Main" className="hidden items-center gap-5 md:flex">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={t.href}
              aria-current={current === t.key ? 'page' : undefined}
              className={`text-sm ${current === t.key ? 'font-semibold text-brand' : 'text-muted'}`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      )}
      {signedIn ? (
        <Link href="/profile" aria-label="Account" className="rounded-full">
          <Avatar name={name} />
        </Link>
      ) : (
        pathname !== '/login' && (
          <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="text-sm font-semibold text-brand">
            Log in
          </Link>
        )
      )}
    </div>
  );
}
