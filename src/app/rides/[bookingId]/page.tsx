import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Avatar, Button, Card, Chip, fieldClass, labelClass, PageHeader } from '@/components/ui';
import { openChatAction } from '@/features/chat/actions';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getRideView } from '@/features/tripday/queries';
import { lagosDateLabel, lagosTime } from '@/lib/time/lagos';
import { getRideReviewState } from '@/features/reviews/queries';
import { reportProblemAction } from '@/features/reviews/actions';
import { messageForCode } from '@/features/reviews/messages';
import { Live } from './live';
import { Unconfirmed } from './unconfirmed';

export const dynamic = 'force-dynamic';

export default async function RidePage({ params, searchParams }: { params: Promise<{ bookingId: string }>; searchParams: Promise<{ reported?: string; e?: string }> }) {
  const { userId } = await requireUser();
  const { bookingId } = await params;
  const sp = await searchParams;
  const now = new Date();
  const v = await getRideView(createAdminSupabase(), userId, bookingId, now);
  if (!v) notFound();
  const { count: contactCount } = await createAdminSupabase()
    .from('emergency_contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  const review = await getRideReviewState(createAdminSupabase(), userId, bookingId, now);
  const problemError = messageForCode(sp.e);
  const live = v.bookingStatus === 'confirmed' || v.bookingStatus === 'boarded';
  const details = (
    <>
      <Card className="flex items-center gap-3">
        <Avatar name={v.driverName} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="break-words font-bold">{v.driverName}</p>
          {v.car && <p className="break-words text-sm text-muted">{v.car}</p>}
        </div>
        <form action={openChatAction}>
          <input type="hidden" name="trip" value={v.tripId} />
          <button type="submit" className="text-sm font-semibold text-brand">Message driver</button>
        </form>
      </Card>
      {v.bookingStatus === 'not_boarded' && <Unconfirmed bookingId={v.bookingId} driverName={v.driverName} />}
      {!live && v.bookingStatus !== 'not_boarded' && <p className="mt-4"><Chip tone="muted">This booking is not active.</Chip></p>}
      {live && v.bookingStatus === 'confirmed' && (
        v.boardingCode ? (
          <Card className="mt-4 text-center">
            <p className="text-sm text-muted">Your boarding code</p>
            <p className="my-1 text-5xl font-extrabold tracking-[0.3em] text-brand">{v.boardingCode}</p>
            <p className="text-xs text-muted">Tell the driver this code when you get in.</p>
          </Card>
        ) : (
          <Card className="mt-4"><p className="text-sm text-muted">Your boarding code appears at {lagosTime(v.codeFrom)}.</p></Card>
        )
      )}
    </>
  );
  return (
    <main className="mx-auto w-full max-w-md p-4">
      {!live && (
        <>
          <PageHeader title={`${v.pickupName} → ${v.dropoffName}`} back={{ href: '/bookings', label: 'My bookings' }}>
            Pickup {lagosDateLabel(v.pickupAt)} {lagosTime(v.pickupAt)}
          </PageHeader>
          {details}
        </>
      )}
      {live && (
        <Live
          bookingId={v.bookingId}
          instanceId={v.instanceId}
          bookingStatus={v.bookingStatus}
          instanceStatus={v.instanceStatus}
          initial={v.location ? { lat: v.location.lat, lng: v.location.lng, recordedAt: v.location.recordedAt.toISOString() } : null}
          stops={v.stops}
          staleSeconds={v.staleSeconds}
          contactCount={contactCount ?? 0}
          title={`${v.pickupName} → ${v.dropoffName}`}
          pickupText={`Pickup ${lagosDateLabel(v.pickupAt)} ${lagosTime(v.pickupAt)}`}
        >
          {details}
        </Live>
      )}
      {sp.reported && <p role="status" className="mt-4 text-brand">Thanks. We&apos;ve paused the driver&apos;s payout while our team looks into it.</p>}
      {problemError && <p role="alert" className="mt-4 text-danger">{problemError}</p>}
      {review.disputed && !sp.reported && <p className="mt-4 text-sm text-muted">Your report is being reviewed.</p>}
      {review.canRate && <Button href={`/rate/${v.bookingId}`} variant="outline" full className="mt-4">Rate your ride</Button>}
      {review.canReportProblem && (
        <Card as="section" className="mt-4">
          <form action={reportProblemAction} className="space-y-2">
            <input type="hidden" name="booking" value={v.bookingId} />
            <label htmlFor="details" className={labelClass}>Report a problem</label>
            <textarea id="details" name="details" required maxLength={1000} rows={3} className={fieldClass} />
            <Button type="submit" variant="outline">Report a problem</Button>
          </form>
        </Card>
      )}
      <Link href={`/report?booking=${v.bookingId}`} className="mt-4 block text-sm font-semibold text-brand underline">Report</Link>
    </main>
  );
}
