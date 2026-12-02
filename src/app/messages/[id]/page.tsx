import Link from "next/link";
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
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-xl font-semibold">{header.otherName}</h1>
      <p className="text-sm text-gray-700">{header.route}</p>
      <Link href={`/report?conversation=${id}`} className="text-sm underline">Report</Link>
      <p className="mt-3 rounded bg-yellow-50 p-2 text-sm text-yellow-900">
        {OFF_APP_WARNING}
      </p>
      <Thread
        conversationId={id}
        userId={userId}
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
