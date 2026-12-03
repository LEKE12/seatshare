import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getConversationHeader } from "@/features/chat/chat";
import { OFF_APP_WARNING } from "@/features/chat/mask";
import { Thread } from "./thread";

export const dynamic = "force-dynamic";

export default async function ThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { userId } = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = createAdminSupabase();
  const header = await getConversationHeader(db, userId, id);
  if (!header) notFound();
  // Newest 200 only (PostgREST caps rows), shown oldest first.
  const { data: msgs } = await db
    .from('messages').select('id, sender_id, body, flagged, created_at').eq('conversation_id', id)
    .order('created_at', { ascending: false }).limit(200);
  const ordered = (msgs ?? []).reverse();
  return (
    <main className="mx-auto w-full max-w-md p-4 pb-44">
      <PageHeader title={header.otherName} back={{ href: '/messages', label: 'All messages' }}>
        <span className="break-words">{header.route}</span>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2">
        <p className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs font-medium text-muted">{OFF_APP_WARNING}</p>
        <Link href={`/report?conversation=${id}`} className="text-sm font-semibold text-brand underline">Report</Link>
      </div>
      <Thread
        conversationId={id}
        userId={userId}
        role={header.role}
        initial={ordered.map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          body: m.body,
          flagged: m.flagged,
        }))}
      />
    </main>
  );
}
