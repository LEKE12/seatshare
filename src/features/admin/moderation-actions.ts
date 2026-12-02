"use server";

import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getNotifier } from "@/features/notify/get-notifier";
import {
  resolveDispute,
  type DisputeOutcome,
} from "@/features/reviews/disputes";
import { setUserStatus, type UserAction } from "./users";
import { resolveReport, reviewRating } from "./queue";

const text = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function setUserStatusAction(formData: FormData): Promise<void> {
  const { userId: adminId } = await requireAdmin();
  const db = createAdminSupabase();
  const target = text(formData, "user");
  const r = await setUserStatus(
    { db, notifier: getNotifier(db) },
    adminId,
    target,
    text(formData, "action") as UserAction,
    text(formData, "note"),
  );
  redirect(
    `/admin/users/${encodeURIComponent(target)}?${r.ok ? "done=1" : r.message ? "e=2" : "e=1"}`,
  );
}

export async function resolveDisputeAction(formData: FormData): Promise<void> {
  const { userId: adminId } = await requireAdmin();
  const db = createAdminSupabase();
  const r = await resolveDispute(
    { db, notifier: getNotifier(db) },
    adminId,
    text(formData, "booking"),
    text(formData, "outcome") as DisputeOutcome,
  );
  redirect(r.ok ? "/admin/queue?done=1" : "/admin/queue?e=1");
}

export async function resolveReportAction(formData: FormData): Promise<void> {
  const { userId: adminId } = await requireAdmin();
  const r = await resolveReport(
    { db: createAdminSupabase() },
    adminId,
    text(formData, "id"),
    text(formData, "note"),
  );
  redirect(r.ok ? "/admin/queue?done=1" : "/admin/queue?e=1");
}

export async function reviewRatingAction(formData: FormData): Promise<void> {
  const { userId: adminId } = await requireAdmin();
  const r = await reviewRating(
    { db: createAdminSupabase() },
    adminId,
    text(formData, "id"),
  );
  redirect(r.ok ? "/admin/queue?done=1" : "/admin/queue?e=1");
}
