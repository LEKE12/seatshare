import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { fileReportAction } from '@/features/reviews/actions';
import { messageForCode } from '@/features/reviews/messages';

export const dynamic = 'force-dynamic';

const REASONS = [
  ['safety', 'Safety concern'],
  ['harassment', 'Harassment'],
  ['off_app_payment', 'Asked me to pay outside the app'],
  ['no_show', 'No-show'],
  ['fake_profile', 'Fake profile'],
  ['other', 'Something else'],
] as const;

export default async function ReportPage({
  searchParams,
}: { searchParams: Promise<{ booking?: string; conversation?: string; done?: string; e?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const error = messageForCode(sp.e);
  if (sp.done) {
    return (
      <main className="mx-auto w-full max-w-md p-6">
        <h1 className="text-2xl font-semibold">Report</h1>
        <p role="status" className="mt-2 text-green-700">Thanks. Our team will look at your report.</p>
        <Link href="/profile" className="mt-4 block underline">Back to your profile</Link>
      </main>
    );
  }
  const booking = /^[0-9a-f-]{36}$/i.test(sp.booking ?? '') ? sp.booking : undefined;
  const conversation = /^[0-9a-f-]{36}$/i.test(sp.conversation ?? '') ? sp.conversation : undefined;
  if (!booking && !conversation) notFound();
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Report</h1>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      <form action={fileReportAction} className="mt-4 space-y-4">
        {booking ? <input type="hidden" name="booking" value={booking} /> : <input type="hidden" name="conversation" value={conversation} />}
        <div>
          <label htmlFor="reason" className="font-medium">What happened?</label>
          <select id="reason" name="reason" required className="mt-1 w-full rounded border p-2">
            {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="details" className="font-medium">Details (optional)</label>
          <textarea id="details" name="details" maxLength={1000} rows={4} className="mt-1 w-full rounded border p-2" />
        </div>
        <button type="submit" className="w-full rounded bg-black p-3 text-white">Send report</button>
      </form>
    </main>
  );
}
