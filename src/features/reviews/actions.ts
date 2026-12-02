"use server";

import { redirect } from "next/navigation";
import { requireActive, requireActiveOrPaused } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { rateBooking } from "./ratings";
import {
  fileReport,
  reportProblem,
  REPORT_REASONS,
  REPORT_UNAVAILABLE,
  type ReportReason,
} from "./reports";
import { codeForMessage } from "./messages";

const text = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function rateAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const bookingId = text(formData, "booking");
  const r = await rateBooking(
    { db: createAdminSupabase() },
    userId,
    bookingId,
    {
      stars: Number(text(formData, "stars")),
      comment: text(formData, "comment"),
      tags: formData.getAll("tags").map(String),
    },
  );
  redirect(
    r.ok
      ? `/rate/${encodeURIComponent(bookingId)}?done=1`
      : `/rate/${encodeURIComponent(bookingId)}?e=${codeForMessage(r.message)}`,
  );
}

/** A paused user must still be able to report someone, so this only needs an active-or-paused account. */
export async function fileReportAction(formData: FormData): Promise<void> {
  const { userId } = await requireActiveOrPaused();
  const booking = text(formData, "booking");
  const conversation = text(formData, "conversation");
  const reason = text(formData, "reason") as ReportReason;
  const back = booking
    ? `booking=${encodeURIComponent(booking)}`
    : `conversation=${encodeURIComponent(conversation)}`;
  if (!REPORT_REASONS.includes(reason))
    redirect(`/report?${back}&e=${codeForMessage(REPORT_UNAVAILABLE)}`);
  const r = await fileReport({ db: createAdminSupabase() }, userId, {
    bookingId: booking || undefined,
    conversationId: booking ? undefined : conversation || undefined,
    reason,
    details: text(formData, "details"),
  });
  redirect(
    r.ok ? "/report?done=1" : `/report?${back}&e=${codeForMessage(r.message)}`,
  );
}

/** A paused passenger must still be able to dispute a ride they took. */
export async function reportProblemAction(formData: FormData): Promise<void> {
  const { userId } = await requireActiveOrPaused();
  const bookingId = text(formData, "booking");
  const r = await reportProblem(
    { db: createAdminSupabase() },
    userId,
    bookingId,
    text(formData, "details"),
  );
  redirect(
    `/rides/${encodeURIComponent(bookingId)}?${r.ok ? "reported=1" : `e=${codeForMessage(r.message)}`}`,
  );
}
