import Link from "next/link";
import { requireVerified } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { lagosDate, lagosTime } from "@/lib/time/lagos";
import { messageForCode } from "@/features/cancel/messages";
import { listPendingRequests } from "@/features/requests/requests";
import { decideRequestAction } from "@/features/requests/actions";

export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; e?: string }>;
}) {
  const { userId } = await requireVerified();
  const sp = await searchParams;
  const requests = await listPendingRequests(createAdminSupabase(), userId);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Seat requests</h1>
      {sp.done === "approved" && (
        <p role="status" className="mt-2 text-green-700">
          Request accepted.
        </p>
      )}
      {sp.done === "declined" && (
        <p role="status" className="mt-2 text-green-700">
          Request declined. The passenger is refunded.
        </p>
      )}
      {messageForCode(sp.e) && (
        <p role="alert" className="mt-2 text-red-700">
          {messageForCode(sp.e)}
        </p>
      )}
      {requests.length === 0 && (
        <p className="mt-4 text-gray-600">No requests waiting.</p>
      )}
      <ul className="mt-4 space-y-4">
        {requests.map((r) => (
          <li key={r.paymentId} className="rounded border p-4">
            <p className="font-medium">{r.passenger}</p>
            <p className="text-sm text-gray-700">
              {r.rating === null ? "New" : `${r.rating.toFixed(1)} stars`} ·{" "}
              {r.trips} completed trip{r.trips === 1 ? "" : "s"}
            </p>
            <p className="mt-1">{r.route}</p>
            <p className="text-sm text-gray-700">
              {r.days.length === 1
                ? `${lagosDate(r.days[0])} ${lagosTime(r.days[0])}`
                : `${r.days.length} days from ${lagosDate(r.days[0])} ${lagosTime(r.days[0])}`}
            </p>
            <p className="text-sm text-gray-600">
              Accept before {lagosTime(r.expiresAt)}
            </p>
            <form action={decideRequestAction} className="mt-2 flex gap-2">
              <input type="hidden" name="payment" value={r.paymentId} />
              <button
                name="decision"
                value="approve"
                className="rounded bg-black px-4 py-2 text-white"
              >
                Accept
              </button>
              <button
                name="decision"
                value="decline"
                className="rounded border border-black px-4 py-2"
              >
                Decline
              </button>
            </form>
          </li>
        ))}
      </ul>
      <Link href="/drive" className="mt-6 block underline">
        Back to your trips
      </Link>
    </main>
  );
}
