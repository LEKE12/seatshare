import Link from 'next/link';
import { Button, Card, PageHeader, fieldClass, labelClass } from '@/components/ui';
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
      <main className="mx-auto w-full max-w-md p-4">
        <PageHeader title="Report" />
        <Card>
          <p role="status" className="font-semibold text-brand">Thanks. Our team will look at your report.</p>
          <Link href="/profile" className="mt-3 block font-semibold text-brand underline">Back to your profile</Link>
        </Card>
      </main>
    );
  }
  const booking = /^[0-9a-f-]{36}$/i.test(sp.booking ?? '') ? sp.booking : undefined;
  const conversation = /^[0-9a-f-]{36}$/i.test(sp.conversation ?? '') ? sp.conversation : undefined;
  if (!booking && !conversation) notFound();
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Report" />
      {error && <p role="alert" className="mb-3 text-danger">{error}</p>}
      <Card as="section">
        <form action={fileReportAction} className="space-y-4">
          {booking ? <input type="hidden" name="booking" value={booking} /> : <input type="hidden" name="conversation" value={conversation} />}
          <div>
            <label htmlFor="reason" className={labelClass}>What happened?</label>
            <select id="reason" name="reason" required className={fieldClass}>
              {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="details" className={labelClass}>Details (optional)</label>
            <textarea id="details" name="details" maxLength={1000} rows={4} className={fieldClass} />
          </div>
          <Button type="submit" full>Send report</Button>
        </form>
      </Card>
    </main>
  );
}
