import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { listConversations } from "@/features/chat/chat";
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
  const { data: conv } = await db
    .from("conversations")
    .select("id, passenger_id, driver_id")
    .eq("id", id)
    .maybeSingle();
  if (!conv || (conv.passenger_id !== userId && conv.driver_id !== userId))
    notFound();
  const summary = (await listConversations(db, userId)).find(
    (c) => c.id === id,
  );
  const { data: msgs } = await db
    .from("messages")
    .select("id, sender_id, body, flagged, created_at")
    .eq("conversation_id", id)
    .order("created_at");
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-xl font-semibold">{summary?.otherName}</h1>
      <p className="text-sm text-gray-700">{summary?.route}</p>
      <p className="mt-3 rounded bg-yellow-50 p-2 text-sm text-yellow-900">
        {OFF_APP_WARNING}
      </p>
      <Thread
        conversationId={id}
        userId={userId}
        initial={(msgs ?? []).map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          body: m.body,
          flagged: m.flagged,
        }))}
      />
    </main>
  );
}
