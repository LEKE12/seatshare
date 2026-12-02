"use server";

import { redirect } from "next/navigation";
import { requireActive } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getNotifier } from "@/features/notify/get-notifier";
import { codeForMessage } from "@/features/cancel/messages";
import { decideRequest } from "./requests";

export async function decideRequestAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const db = createAdminSupabase();
  const result = await decideRequest(
    { db, notifier: getNotifier(db) },
    userId,
    String(formData.get("payment") ?? ""),
    formData.get("decision") === "approve",
  );
  if (!result.ok)
    redirect(`/drive/requests?e=${codeForMessage(result.message)}`);
  redirect(
    `/drive/requests?done=${formData.get("decision") === "approve" ? "approved" : "declined"}`,
  );
}
