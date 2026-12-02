import Link from 'next/link';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getApplication } from '@/features/driver/application';

export default async function StatusPage() {
  const { userId } = await requireVerified();
  const app = await getApplication(createAdminSupabase(), userId);

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Driver application</h1>
      {!app && (
        <p className="mt-3">You haven&apos;t started yet. <Link href="/driver/apply" className="underline">Start your application</Link></p>
      )}
      {app?.status === 'draft' && (
        <p className="mt-3">Your application is not submitted yet. <Link href="/driver/apply" className="underline">Continue</Link></p>
      )}
      {app?.status === 'submitted' && <p className="mt-3">Under review. We&apos;ll update this page when we&apos;ve checked your application.</p>}
      {app?.status === 'approved' && <p className="mt-3 text-green-700">Approved. You can now offer rides.</p>}
      {app?.status === 'rejected' && (
        <div className="mt-3">
          <p className="text-red-700">Not approved.</p>
          {app.rejectionReason && <p className="mt-1">Reason: {app.rejectionReason}</p>}
          <Link href="/driver/apply" className="mt-3 inline-block rounded bg-black px-4 py-2 text-white">Edit and resubmit</Link>
        </div>
      )}
    </main>
  );
}
