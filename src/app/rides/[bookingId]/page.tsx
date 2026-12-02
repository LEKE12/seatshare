import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getRideView } from '@/features/tripday/queries';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { Live } from './live';
import { Unconfirmed } from './unconfirmed';

export const dynamic = 'force-dynamic';

export default async function RidePage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { userId } = await requireUser();
  const { bookingId } = await params;
  const now = new Date();
  const v = await getRideView(createAdminSupabase(), userId, bookingId, now);
  if (!v) notFound();
  const { count: contactCount } = await createAdminSupabase()
    .from('emergency_contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  const live = v.bookingStatus === 'confirmed' || v.bookingStatus === 'boarded';
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href="/bookings" className="text-sm underline">My bookings</Link>
      <h1 className="mt-2 text-2xl font-semibold">{v.pickupName} → {v.dropoffName}</h1>
      <p className="text-gray-700">Pickup {lagosDate(v.pickupAt)} {lagosTime(v.pickupAt)} · {v.driverName}</p>
      {v.car && <p className="text-sm text-gray-700">{v.car}</p>}
      {v.bookingStatus === 'not_boarded' && <Unconfirmed bookingId={v.bookingId} driverName={v.driverName} />}
      {!live && v.bookingStatus !== 'not_boarded' && <p className="mt-2">This booking is not active.</p>}
      {live && v.bookingStatus === 'confirmed' && (
        v.boardingCode ? (
          <div className="mt-4 rounded border p-4 text-center">
            <p className="text-sm text-gray-700">Your boarding code</p>
            <p className="text-4xl font-semibold tracking-widest">{v.boardingCode}</p>
            <p className="text-xs text-gray-600">Tell the driver this code when you get in.</p>
          </div>
        ) : (
          <p className="mt-4 text-sm text-gray-700">Your boarding code appears at {lagosTime(v.codeFrom)}.</p>
        )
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
        />
      )}
    </main>
  );
}
