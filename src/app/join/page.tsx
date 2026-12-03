import Link from 'next/link';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { Button, Card, Chip, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { getMembership } from '@/features/companies/queries';
import { companyMessageForCode } from '@/features/companies/messages';
import {
  finishEmailJoinAction, joinWithCodeAction, leaveCompanyAction, startEmailJoinAction,
} from '@/features/companies/actions';

export const dynamic = 'force-dynamic';

export default async function JoinPage({ searchParams }: { searchParams: Promise<{ e?: string; done?: string; step?: string }> }) {
  const { userId } = await requireUser('/join');
  const sp = await searchParams;
  const db = createAdminSupabase();
  const [membership, { data: profile }] = await Promise.all([
    getMembership(db, userId),
    db.from('profiles').select('verification_status').eq('id', userId).single(),
  ]);
  const error = companyMessageForCode(sp.e);
  const done = companyMessageForCode(sp.done);
  const notices = (
    <>
      {done && <p role="status" className="text-sm font-medium text-brand">{done}</p>}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
    </>
  );

  if (membership) {
    return (
      <main className="mx-auto w-full max-w-md space-y-4 p-4">
        <PageHeader title="Your company" back={{ href: '/profile', label: 'Profile' }} />
        {notices}
        <Card>
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 break-words text-lg font-bold">{membership.companyName}</p>
            <Chip tone="brand">{membership.role === 'admin' ? 'Company admin' : 'Staff'}</Chip>
          </div>
          <p className="mt-1 text-sm text-muted">You can post and find group trips for your company.</p>
          {membership.role === 'admin' ? (
            <Button href="/company" full className="mt-3">Open company portal</Button>
          ) : (
            <form action={leaveCompanyAction} className="mt-3">
              <Button type="submit" variant="danger" full>Leave company</Button>
            </form>
          )}
        </Card>
      </main>
    );
  }

  if (profile?.verification_status !== 'verified') {
    return (
      <main className="mx-auto w-full max-w-md space-y-4 p-4">
        <PageHeader title="Join your company" back={{ href: '/profile', label: 'Profile' }} />
        <Card>
          <p className="text-muted">Finish verifying your identity first.</p>
          <Button href="/onboarding/verify" full className="mt-3">Verify now</Button>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader title="Join your company" back={{ href: '/profile', label: 'Profile' }}>
        Ride with colleagues on group trips. Use your company&apos;s invite code or your work email.
      </PageHeader>
      {notices}
      {sp.step === 'code' ? (
        <Card>
          <h2 className="mb-3 font-semibold">Enter your email code</h2>
          <form action={finishEmailJoinAction} className="space-y-3">
            <div>
              <label htmlFor="emailCode" className={labelClass}>Code from your email</label>
              <input id="emailCode" name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" className={fieldClass} />
            </div>
            <Button type="submit" full>Confirm code</Button>
          </form>
          <p className="mt-3 text-sm text-muted">
            It expires in 15 minutes. <Link href="/join" className="font-semibold text-brand">Use a different email</Link>
          </p>
        </Card>
      ) : (
        <>
          <Card>
            <h2 className="mb-3 font-semibold">Invite code</h2>
            <form action={joinWithCodeAction} className="space-y-3">
              <div>
                <label htmlFor="code" className={labelClass}>Company invite code</label>
                <input id="code" name="code" required maxLength={8} autoCapitalize="characters" autoComplete="off" className={`${fieldClass} font-mono uppercase tracking-widest`} />
              </div>
              <Button type="submit" full>Join company</Button>
            </form>
          </Card>
          <Card>
            <h2 className="mb-3 font-semibold">Work email</h2>
            <form action={startEmailJoinAction} className="space-y-3">
              <div>
                <label htmlFor="email" className={labelClass}>Your work email</label>
                <input id="email" name="email" type="email" required autoComplete="email" placeholder="you@company.ng" className={fieldClass} />
              </div>
              <Button type="submit" variant="outline" full>Email me a code</Button>
            </form>
          </Card>
        </>
      )}
    </main>
  );
}
