"use server";

import { redirect } from "next/navigation";
import { requireActive, requireActiveOrPaused } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getNotifier } from "@/features/notify/get-notifier";
import { codeForMessage } from "@/features/chat/messages";
import { openDriverConversation } from "@/features/chat/chat";
import { startTrip } from "./start";
import { updateLocation } from "./location";
import { boardPassenger } from "./boarding";
import { sendQuickMessage } from "./quick-messages";
import { arriveAtStop, markNoShow, dropOff } from "./stops";
import { endTrip, answerUnconfirmed } from "./end";

export async function startTripAction(
  instanceId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { userId } = await requireActive();
  const db = createAdminSupabase();
  return startTrip({ db, notifier: getNotifier(db) }, userId, instanceId);
}

// A paused driver may still finish a trip already in progress (board, check in, no-show, drop off, end, location);
// starting one needs an active account.
export async function updateLocationAction(
  instanceId: string,
  p: { lat: number; lng: number; accuracyM: number },
): Promise<{ ok: boolean }> {
  const { userId } = await requireActiveOrPaused();
  return updateLocation({ db: createAdminSupabase() }, userId, instanceId, p);
}

export async function boardPassengerAction(
  instanceId: string,
  code: string,
): Promise<
  | { ok: true; passenger: string; bookingId: string }
  | { ok: false; message: string }
> {
  const { userId } = await requireActiveOrPaused();
  return boardPassenger(
    { db: createAdminSupabase() },
    userId,
    instanceId,
    code,
  );
}

export async function arriveAtStopAction(
  instanceId: string,
  position: number,
  at: { lat: number; lng: number },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { userId } = await requireActiveOrPaused();
  return arriveAtStop({ db: createAdminSupabase() }, userId, instanceId, position, at);
}

export async function markNoShowAction(
  bookingId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { userId } = await requireActiveOrPaused();
  return markNoShow({ db: createAdminSupabase() }, userId, bookingId);
}

export async function dropOffAction(
  bookingId: string,
): Promise<{ ok: boolean; ended?: boolean }> {
  const { userId } = await requireActiveOrPaused();
  const db = createAdminSupabase();
  return dropOff({ db, notifier: getNotifier(db) }, userId, bookingId);
}

export async function endTripAction(
  instanceId: string,
): Promise<
  | { ok: true; completed: number; notBoarded: number }
  | { ok: false; message: string }
> {
  const { userId } = await requireActiveOrPaused();
  const db = createAdminSupabase();
  return endTrip({ db, notifier: getNotifier(db) }, userId, instanceId);
}

export async function answerUnconfirmedAction(
  bookingId: string,
  rode: boolean,
): Promise<{ ok: boolean }> {
  const { userId } = await requireActiveOrPaused();
  return answerUnconfirmed({ db: createAdminSupabase() }, userId, bookingId, rode);
}

export async function sendQuickMessageAction(
  bookingId: string,
  text: string,
): Promise<{ ok: boolean }> {
  const { userId } = await requireActive();
  return sendQuickMessage(
    { db: createAdminSupabase() },
    userId,
    bookingId,
    text,
  );
}

/** "Message" button on the driver's trip page: opens the thread with a booked passenger. */
export async function openDriverChatAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const r = await openDriverConversation(
    createAdminSupabase(),
    userId,
    String(formData.get("booking") ?? ""),
  );
  if (!r.ok) redirect(`/messages?error=${codeForMessage(r.message)}`);
  redirect(`/messages/${r.conversationId}`);
}
