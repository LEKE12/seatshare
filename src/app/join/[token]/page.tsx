import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Button, Card, EmptyState, PageHeader } from '@/components/ui';
import { previewInvite } from '@/features/companies/invites';
import { acceptInviteAction } from '@/features/companies/actions';
import { companyMessageForCode } from '@/features/companies/messages';

export const dynamic = 'force-dynamic';

export default async function InvitePage({
  params, searchParams,
}: { params: Promise<{ token: string }>; searchParams: Promise<{ e?: string }> }) {
  const { token } = await params;
  await requireUser(`/join/${token}`);
  const error = companyMessageForCode((await searchParams).e);
  const company = /^[A-Za-z0-9_-]{43}$/.test(token) ? await previewInvite(createAdminSupabase(), token) : null;
  if (!company) {
    return (
      <main className="mx-auto w-full max-w-md space-y-4 p-4">
        <PageHeader title="Company invite" back={{ href: '/join', label: 'Join with a code' }} />
        {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
        <EmptyState title="This invite link isn't valid any more.">Ask your company admin for a new one.</EmptyState>
      </main>
    );
  }
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Company invite" back={{ href: '/profile', label: 'Profile' }} />
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      <Card>
        <p className="text-sm text-muted">You&apos;re invited to ride with</p>
        <p className="break-words text-xl font-bold">{company}</p>
        <form action={acceptInviteAction} className="mt-4">
          <input type="hidden" name="token" value={token} />
          <Button type="submit" full>Join {company}</Button>
        </form>
      </Card>
    </main>
  );
}
