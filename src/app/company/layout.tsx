import Link from 'next/link';
import { requireCompanyAdmin } from '@/features/companies/guards';

const LINKS = [
  ['/company', 'Overview'],
  ['/company/staff', 'Staff'],
  ['/company/invites', 'Invites'],
  ['/company/billing', 'Billing'],
] as const;

export default async function CompanyLayout({ children }: { children: React.ReactNode }) {
  await requireCompanyAdmin();
  return (
    <>
      <nav aria-label="Company portal" className="mx-auto flex w-full max-w-md gap-2 overflow-x-auto px-4 pt-4">
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} className="shrink-0 rounded-full border border-line bg-white px-3 py-1.5 text-sm font-semibold text-brand">{label}</Link>
        ))}
      </nav>
      {children}
    </>
  );
}
