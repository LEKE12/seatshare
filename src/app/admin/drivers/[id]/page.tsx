import { notFound } from 'next/navigation';
import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { CHECKLIST, getApplicationForReview } from '@/features/admin/review';
import { adminMessageForCode } from '@/features/admin/messages';
import { NIGERIAN_BANKS } from '@/features/driver/banks';
import { approveAction, rejectAction } from '@/features/admin/actions';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Row({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="flex justify-between gap-3 py-1">
      <dt className="text-gray-600">{label}</dt>
      <dd className="text-right">{value ?? '-'}</dd>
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
    <main className="mx-auto w-full max-w-xl p-4">
      <Link href="/admin/drivers" className="text-sm underline">Back to queue</Link>
      <h1 className="mt-2 text-2xl font-semibold">{view.fullName}</h1>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {!reviewable && <p className="mt-2">This application is {view.status}.</p>}

      {view.avatarUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={view.avatarUrl} alt={`${view.fullName} selfie`} className="mt-3 h-32 w-32 rounded object-cover" />
      )}

      <h2 className="mt-4 font-semibold">Identity</h2>
      <dl className="divide-y">
        <Row label="Gender" value={view.gender} />
        <Row label="Date of birth" value={view.dateOfBirth} />
        <Row label="Licence number" value={view.licenceNumber} />
        <Row label="Licence expiry" value={view.licenceExpiry} />
        <Row label="Bank" value={bank} />
        <Row label="Bank account name" value={view.bankAccountName} />
      </dl>

      <h2 className="mt-4 font-semibold">Vehicle</h2>
      <dl className="divide-y">
        <Row label="Plate" value={view.plate} />
        <Row label="Make / model" value={[view.make, view.model].filter(Boolean).join(' ')} />
        <Row label="Colour" value={view.colour} />
        <Row label="Year" value={view.year} />
        <Row label="Seats" value={view.seats} />
      </dl>

      <h2 className="mt-4 font-semibold">Documents</h2>
      <ul className="mt-2 grid grid-cols-2 gap-3">
        {view.documents.map((d) => (
          <li key={d.kind} className="text-sm">
            <p className="mb-1">{d.kind.replace('_', ' ')}</p>
            {!d.url ? <span>Unavailable</span> : d.isPdf ? (
              <a href={d.url} target="_blank" rel="noreferrer" className="underline">Open PDF</a>
            ) : (
              <a href={d.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={d.url} alt={d.kind.replace('_', ' ')} className="h-28 w-full rounded object-cover" loading="lazy" />
              </a>
            )}
          </li>
        ))}
      </ul>

      {reviewable && (
        <>
          <form action={approveAction} className="mt-6 space-y-2 rounded border p-3">
            <input type="hidden" name="id" value={view.id} />
            <h2 className="font-semibold">Checklist</h2>
            {CHECKLIST.map((c) => (
              <label key={c.key} className="flex items-start gap-2">
                <input type="checkbox" name={c.key} className="mt-1" /> <span>{c.label}</span>
              </label>
            ))}
            <button type="submit" className="rounded bg-black px-4 py-2 text-white">Approve</button>
          </form>

          <form action={rejectAction} className="mt-4 space-y-2 rounded border p-3">
            <input type="hidden" name="id" value={view.id} />
            <label htmlFor="reason" className="font-semibold">Reason for rejection (shown to the driver)</label>
            <textarea id="reason" name="reason" required minLength={10} maxLength={500} rows={3} className="w-full rounded border p-2" />
            <button type="submit" className="rounded border border-red-700 px-4 py-2 text-red-700">Reject</button>
          </form>
        </>
      )}
    </main>
  );
}
