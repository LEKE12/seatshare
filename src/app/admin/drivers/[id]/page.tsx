import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { CHECKLIST, getApplicationForReview } from '@/features/admin/review';
import { adminMessageForCode } from '@/features/admin/messages';
import { NIGERIAN_BANKS } from '@/features/driver/banks';
import { Button, Card, Chip, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { approveAction, rejectAction } from '@/features/admin/actions';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Row({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="flex justify-between gap-3 py-2">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right">{value ?? '-'}</dd>
    </div>
  );
}

export default async function ReviewPage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const view = await getApplicationForReview(createAdminSupabase(), id).catch(() => null);
  if (!view) notFound();
  const error = adminMessageForCode((await searchParams).error);
  const bank = NIGERIAN_BANKS.find((b) => b.code === view.bankCode)?.name ?? view.bankCode;
  const reviewable = view.status === 'submitted';

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title={view.fullName} back={{ href: '/admin/drivers', label: 'Back to queue' }} />
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      {!reviewable && <p className="text-sm">This application is <Chip tone="muted">{view.status}</Chip>.</p>}

      {view.avatarUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={view.avatarUrl} alt={`${view.fullName} selfie`} className="h-32 w-32 rounded-2xl object-cover" />
      )}

      <Card as="section">
        <h2 className="font-semibold">Identity</h2>
        <dl className="divide-y divide-line text-sm">
          <Row label="Gender" value={view.gender} />
          <Row label="Date of birth" value={view.dateOfBirth} />
          <Row label="Licence number" value={view.licenceNumber} />
          <Row label="Licence expiry" value={view.licenceExpiry} />
          <Row label="Bank" value={bank} />
          <Row label="Bank account name" value={view.bankAccountName} />
        </dl>
      </Card>

      <Card as="section">
        <h2 className="font-semibold">Vehicle</h2>
        <dl className="divide-y divide-line text-sm">
          <Row label="Plate" value={view.plate} />
          <Row label="Make / model" value={[view.make, view.model].filter(Boolean).join(' ')} />
          <Row label="Colour" value={view.colour} />
          <Row label="Year" value={view.year} />
          <Row label="Seats" value={view.seats} />
        </dl>
      </Card>

      <Card as="section">
        <h2 className="font-semibold">Documents</h2>
        <ul className="mt-2 grid grid-cols-2 gap-3">
          {view.documents.map((d) => (
            <li key={d.kind} className="text-sm">
              <p className="mb-1">{d.kind.replace('_', ' ')}</p>
              {!d.url ? <span>Unavailable</span> : d.isPdf ? (
                <a href={d.url} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">Open PDF</a>
              ) : (
                <a href={d.url} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={d.url} alt={d.kind.replace('_', ' ')} className="h-28 w-full rounded-xl object-cover" loading="lazy" />
                </a>
              )}
            </li>
          ))}
        </ul>
      </Card>

      {reviewable && (
        <>
          <Card>
            <form action={approveAction} className="space-y-3">
              <input type="hidden" name="id" value={view.id} />
              <h2 className="font-semibold">Checklist</h2>
              {CHECKLIST.map((c) => (
                <label key={c.key} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name={c.key} className="mt-1 accent-brand" /> <span>{c.label}</span>
                </label>
              ))}
              <Button type="submit" full>Approve</Button>
            </form>
          </Card>

          <Card>
            <form action={rejectAction} className="space-y-3">
              <input type="hidden" name="id" value={view.id} />
              <label htmlFor="reason" className={labelClass}>Reason for rejection (shown to the driver)</label>
              <textarea id="reason" name="reason" required minLength={10} maxLength={500} rows={3} className={fieldClass} />
              <Button type="submit" variant="danger" full>Reject</Button>
            </form>
          </Card>
        </>
      )}
    </main>
  );
}
