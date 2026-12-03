import Link from "next/link";
import { Avatar, Card, EmptyState, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { listConversations } from "@/features/chat/chat";
import { messageForCode } from "@/features/chat/messages";

export const dynamic = "force-dynamic";

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { userId } = await requireUser();
  const { error } = await searchParams;
  const err = messageForCode(error);
  const list = await listConversations(createAdminSupabase(), userId);
  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Messages" />
      {err && (
        <p role="alert" className="mb-3 text-danger">
          {err}
        </p>
      )}
      {list.length === 0 ? (
        <EmptyState title="No messages yet">Message a driver from your trip and the chat will show up here.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {list.map((c) => (
            <Card as="li" key={c.id} className="!p-0">
              <Link href={`/messages/${c.id}`} className="flex items-center gap-3 p-4">
                <Avatar name={c.otherName} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{c.otherName}</p>
                  <p className="truncate text-xs text-muted">{c.route}</p>
                  <p className="truncate text-sm">{c.lastMessage ?? "No messages yet."}</p>
                </div>
              </Link>
            </Card>
          ))}
        </ul>
      )}
    </main>
  );
}
