import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';

const LINKS = [
  ['/admin/queue', 'Queue'],
  ['/admin/users', 'Users'],
  ['/admin/drivers', 'Drivers'],
  ['/admin/alerts', 'Alerts'],
  ['/admin/chat-flags', 'Chat flags'],
  ['/admin/money', 'Money'],
  ['/admin/routes', 'Routes'],
  ['/admin/companies', 'Companies'],
  ['/admin/settings', 'Settings'],
] as const;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <>
      <nav aria-label="Admin" className="mx-auto flex w-full max-w-3xl gap-2 overflow-x-auto px-4 py-3">
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} className="shrink-0 rounded-full border border-line bg-white px-3 py-1.5 text-sm font-semibold text-brand">{label}</Link>
        ))}
      </nav>
      {children}
    </>
  );
}
