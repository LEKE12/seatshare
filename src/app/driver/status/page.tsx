import { Button, Card, Chip, PageHeader } from '@/components/ui';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getApplication } from '@/features/driver/application';

export default async function StatusPage() {
  const { userId } = await requireVerified();
  const app = await getApplication(createAdminSupabase(), userId);

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Driver application" />
      <Card className="space-y-3">
        {!app && (
          <>
            <Chip tone="muted">Not started</Chip>
            <p>You haven&apos;t started yet.</p>
            <Button href="/driver/apply" full>Start your application</Button>
          </>
        )}
        {app?.status === 'draft' && (
          <>
            <Chip tone="muted">Draft</Chip>
            <p>Your application is not submitted yet.</p>
            <Button href="/driver/apply" full>Continue</Button>
          </>
        )}
        {app?.status === 'submitted' && (
          <>
            <Chip tone="accent">In review</Chip>
            <p>Under review. We&apos;ll update this page when we&apos;ve checked your application.</p>
            <p className="text-sm text-muted">Reviews take up to 2 working days.</p>
          </>
        )}
        {app?.status === 'approved' && (
          <>
            <Chip tone="brand">Approved</Chip>
            <p className="font-semibold text-brand">Approved. You can now offer rides.</p>
            <Button href="/drive/new" full>Offer a ride</Button>
          </>
        )}
        {app?.status === 'rejected' && (
          <>
            <Chip tone="danger">Not approved</Chip>
            <p className="font-semibold">Not approved.</p>
            {app.rejectionReason && <p className="break-words text-sm">Reason: {app.rejectionReason}</p>}
            <Button href="/driver/apply" full>Edit and resubmit</Button>
          </>
        )}
      </Card>
    </main>
  );
}
