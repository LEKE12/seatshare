"use server";

import { redirect } from "next/navigation";
import { requireVerified, requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { openConversation, sendMessage } from "./chat";
import { codeForMessage } from "./messages";

/** Opens (or reuses) the conversation for a trip, then goes to the thread. Used by "Message driver" buttons. */
export async function openChatAction(formData: FormData): Promise<void> {
  const { userId } = await requireVerified();
  const r = await openConversation(
    createAdminSupabase(),
    userId,
    String(formData.get("trip") ?? ""),
  );
  if (!r.ok) redirect(`/messages?error=${codeForMessage(r.message)}`);
  redirect(`/messages/${r.conversationId}`);
}

export async function sendMessageAction(
  conversationId: string,
  text: string,
): Promise<{ ok: true; flagged: boolean } | { ok: false; message: string }> {
  const { userId } = await requireUser();
  return sendMessage(
    { db: createAdminSupabase() },
    userId,
    conversationId,
    text,
  );
}
