import { Avatar, Button, Card, Chip, EmptyState, PageHeader } from "@/components/ui";
import { requireVerified } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { lagosDateLabel, lagosTime } from "@/lib/time/lagos";
import { messageForCode } from "@/features/cancel/messages";
import { reputationLabel } from "@/features/reviews/format";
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
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Seat requests" back={{ href: "/drive", label: "Back to your trips" }} />
      {sp.done === "approved" && (
        <p role="status" className="mb-3 text-sm font-semibold text-brand">
          Request accepted.
        </p>
      )}
      {sp.done === "declined" && (
        <p role="status" className="mb-3 text-sm font-semibold text-brand">
          Request declined. The passenger is refunded.
        </p>
      )}
      {messageForCode(sp.e) && (
        <p role="alert" className="mb-3 text-sm font-semibold text-danger">
          {messageForCode(sp.e)}
        </p>
      )}
      {requests.length === 0 && <EmptyState title="No requests waiting">New seat requests will show up here.</EmptyState>}
      <ul className="space-y-3">
        {requests.map((r) => (
          <Card as="li" key={r.paymentId}>
            <div className="flex items-center gap-3">
              <Avatar name={r.passenger} />
              <div className="min-w-0 flex-1">
                <p className="break-words font-bold">{r.passenger}</p>
                <p className="text-sm text-muted">{reputationLabel({ avg: r.rating, trips: r.trips })}</p>
              </div>
            </div>
            <p className="mt-3 break-words text-sm font-semibold">{r.route}</p>
            <p className="text-sm text-muted">
              {r.days.length === 1
                ? `${lagosDateLabel(r.days[0])} ${lagosTime(r.days[0])}`
                : `${r.days.length} days from ${lagosDateLabel(r.days[0])} ${lagosTime(r.days[0])}`}
            </p>
            <div className="mt-2">
              <Chip tone="accent">Accept before {lagosTime(r.expiresAt)}</Chip>
            </div>
            <form action={decideRequestAction} className="mt-3 grid grid-cols-2 gap-2">
              <input type="hidden" name="payment" value={r.paymentId} />
              <Button type="submit" name="decision" value="approve">
                Accept
              </Button>
              <Button type="submit" name="decision" value="decline" variant="outline">
                Decline
              </Button>
            </form>
          </Card>
        ))}
      </ul>
    </main>
  );
}
