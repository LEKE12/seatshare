import Link from 'next/link';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { messageForCode } from '@/lib/auth/account-status';
import { canPostTrips } from '@/features/trips/queries';

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { userId, phone } = await requireUser();
  const notice = messageForCode((await searchParams).e);
  const db = createAdminSupabase();
  const { data: p } = await db
    .from('profiles').select('first_name, last_name, photo_path, verification_status').eq('id', userId).single();
  const { count: unread } = await db
    .from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('read_at', null);
  const { count: contacts } = await db
    .from('emergency_contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  const verified = p?.verification_status === 'verified';
  const isDriver = verified && (await canPostTrips(db, userId)).ok;
  const photoUrl = p?.photo_path
    ? (await db.storage.from('avatars').createSignedUrl(p.photo_path, 3600)).data?.signedUrl
    : undefined;

  return (
    <main className="mx-auto w-full max-w-sm p-6">
      <h1 className="text-2xl font-semibold">Your profile</h1>
      {notice && <p role="alert" className="mt-2 text-red-700">{notice}</p>}
      <p className="mt-2 text-gray-600">Signed in as {phone}</p>
      {verified ? (
        <section className="mt-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photoUrl && <img src={photoUrl} alt="Your profile photo" className="h-24 w-24 rounded-full object-cover" />}
          <p className="mt-3 text-xl font-medium">{p?.first_name} {p?.last_name}</p>
          <span className="mt-1 inline-block rounded bg-green-100 px-2 py-0.5 text-sm text-green-800">Verified</span>
          <Link href="/search" className="mt-6 block w-full rounded border border-black p-3 text-center">
            Find a ride
          </Link>
          <Link href="/notifications" className="mt-3 block w-full rounded border border-black p-3 text-center">
            Notifications{unread ? ` (${unread} new)` : ''}
          </Link>
          <Link href="/messages" className="mt-3 block w-full rounded border border-black p-3 text-center">
            Messages
          </Link>
          <Link href="/profile/emergency-contacts" className="mt-3 block w-full rounded border border-black p-3 text-center">
            Emergency contacts ({contacts ?? 0})
          </Link>
          {isDriver ? (
            <Link href="/drive" className="mt-3 block w-full rounded bg-black p-3 text-center text-white">
              Drive
            </Link>
          ) : (
            <Link href="/driver/apply" className="mt-3 block w-full rounded bg-black p-3 text-center text-white">
              Become a driver
            </Link>
          )}
        </section>
      ) : (
        <section className="mt-6">
          <p className="text-gray-700">Verify your identity to unlock driving.</p>
          <Link href="/onboarding/verify" className="mt-3 block w-full rounded bg-black p-3 text-center text-white">
            Verify now
          </Link>
        </section>
      )}
    </main>
  );
}
