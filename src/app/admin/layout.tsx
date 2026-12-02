import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';

const LINKS = [
  ['/admin/queue', 'Queue'],
  ['/admin/users', 'Users'],
  ['/admin/drivers', 'Drivers'],
  ['/admin/alerts', 'Alerts'],
  ['/admin/chat-flags', 'Chat flags'],
  ['/admin/money', 'Money'],
] as const;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <>
      <nav aria-label="Admin" className="mx-auto flex w-full max-w-3xl flex-wrap gap-4 border-b p-4 text-sm">
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} className="underline">{label}</Link>
        ))}
      </nav>
      {children}
    </>
  );
}
