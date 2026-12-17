import Link from 'next/link';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { messageForCode } from '@/lib/auth/account-status';
import { canPostTrips } from '@/features/trips/queries';
import { getMembership } from '@/features/companies/queries';
import { Avatar, Button, Card, Chip } from '@/components/ui';
import { logOutAction } from '@/features/auth/actions';
import { PushOptIn } from '@/components/shell/push-opt-in';
import { InstallHint } from '@/components/shell/install-hint';
import { env } from '@/lib/env';

function LinkRow({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="flex items-center justify-between gap-3 px-4 py-3.5 text-[15px] font-semibold">
      <span>{children}</span>
      <span aria-hidden="true" className="text-muted">›</span>
    </Link>
  );
}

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
  const membership = verified ? await getMembership(db, userId) : null;
  const isDriver = verified && (await canPostTrips(db, userId)).ok;
  const photoUrl = p?.photo_path
    ? (await db.storage.from('avatars').createSignedUrl(p.photo_path, 3600)).data?.signedUrl
    : undefined;

  const name = [p?.first_name, p?.last_name].filter(Boolean).join(' ');
  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <h1 className="text-2xl font-bold tracking-tight">Your profile</h1>
      {notice && <p role="alert" className="text-sm font-medium text-danger">{notice}</p>}
      {verified ? (
        <>
          <Card className="flex items-center gap-4">
            <Avatar name={name || 'You'} photoUrl={photoUrl} size="lg" />
            <div className="min-w-0">
              <p className="break-words text-lg font-bold">{p?.first_name} {p?.last_name}</p>
              <p className="break-words text-sm text-muted">Signed in as {phone}</p>
              <div className="mt-1"><Chip tone="brand">Verified</Chip></div>
            </div>
          </Card>
          <Card className="divide-y divide-line !p-0">
            <LinkRow href="/profile/emergency-contacts">Emergency contacts ({contacts ?? 0})</LinkRow>
            {membership ? (
              <LinkRow href={membership.role === 'admin' ? '/company' : '/join'}>Company: {membership.companyName}</LinkRow>
            ) : (
              <LinkRow href="/join">Join your company</LinkRow>
            )}
            <LinkRow href="/notifications">Notifications{unread ? ` (${unread} new)` : ''}</LinkRow>
            {isDriver ? (
              <LinkRow href="/drive">Drive</LinkRow>
            ) : (
              <LinkRow href="/driver/apply">Become a driver</LinkRow>
            )}
          </Card>
        </>
      ) : (
        <Card>
          <p className="text-sm text-muted">Signed in as {phone}</p>
          <div className="mt-2"><Chip tone="accent">Not verified</Chip></div>
          <p className="mt-3 text-muted">Verify your identity to unlock driving.</p>
          <Button href="/onboarding/verify" full className="mt-3">Verify now</Button>
        </Card>
      )}
      <PushOptIn vapidPublicKey={env.NEXT_PUBLIC_VAPID_PUBLIC_KEY} />
      <InstallHint />
      <form action={logOutAction}>
        <Button type="submit" variant="outline" full>Log out</Button>
      </form>
    </main>
  );
}
