import Link from "next/link";
import { Card, Chip, EmptyState, PageHeader } from "@/components/ui";
import { lagosDateLabel, lagosTime } from "@/lib/time/lagos";
import { requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const { userId } = await requireUser();
  const db = createAdminSupabase();
  const { data } = await db
    .from("notifications")
    .select("id, title, body, url, created_at, read_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);
  const list = data ?? [];
  // Viewing marks everything read; the rows above were fetched first so unread ones still show as new.
  await db
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("read_at", null);
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Notifications" />
      {list.length === 0 ? (
        <EmptyState title="Nothing yet">Updates about your trips will show up here.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {list.map((n) => {
            const inner = (
              <>
                <p className="flex items-start justify-between gap-2">
                  <span className={`min-w-0 break-words ${n.read_at ? "font-medium" : "font-bold"}`}>{n.title}</span>
                  {!n.read_at && <Chip tone="accent">New</Chip>}
                </p>
                <p className="mt-0.5 break-words text-sm text-ink">{n.body}</p>
                <p className="mt-1 text-xs text-muted">
                  {lagosDateLabel(new Date(n.created_at))} {lagosTime(new Date(n.created_at))}
                </p>
              </>
            );
            return (
              <Card as="li" key={n.id}>
                {n.url ? <Link href={n.url} className="block">{inner}</Link> : inner}
              </Card>
            );
          })}
        </ul>
      )}
    </main>
  );
}
