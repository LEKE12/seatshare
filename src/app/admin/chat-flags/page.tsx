import { requireAdmin } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { lagosDate, lagosTime } from "@/lib/time/lagos";
import { listFlaggedSenders } from "@/features/chat/chat";
import { Card, Chip, EmptyState, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function ChatFlagsPage() {
  await requireAdmin();
  const rows = await listFlaggedSenders(createAdminSupabase());
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Chat flags">People with 3 or more flagged messages in the last 7 days.</PageHeader>
      {rows.length === 0 ? (
        <EmptyState title="No one flagged." />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <Card as="li" key={r.userId} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words font-semibold">{r.name}</span>
              <Chip tone="danger">{r.count} flagged</Chip>
              <span className="w-full text-sm text-muted">
                {lagosDate(r.lastAt)} {lagosTime(r.lastAt)}
              </span>
            </Card>
          ))}
        </ul>
      )}
    </main>
  );
}
