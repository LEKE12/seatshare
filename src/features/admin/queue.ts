import type { SupabaseClient } from "@supabase/supabase-js";
import { displayName, listFlaggedSenders } from "@/features/chat/chat";
import { assertAdmin, NotAdminError } from "./review";

export type QueueItem = {
  kind: "report" | "low_rating" | "chat_flags" | "alert" | "dispute";
  id: string;
  userName: string;
  summary: string;
  createdAt: Date;
};

type NameRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
};
const nameOf = (rows: NameRow[], id: string) =>
  displayName(rows.find((p) => p.id === id));

/** Open moderation items, newest first, with emergency alerts before everything else. userName is the person the item is about. */
export async function listQueue(
  db: SupabaseClient,
  now: Date,
): Promise<QueueItem[]> {
  const [alerts, reports, disputes, lowSetting, flags] = await Promise.all([
    db
      .from("emergency_alerts")
      .select("id, user_id, note, created_at")
      .eq("status", "open")
      .limit(200),
    db
      .from("reports")
      .select(
        "id, reporter_id, reported_user_id, booking_id, reason, details, is_dispute, created_at",
      )
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(200),
    db
      .from("bookings")
      .select("id, passenger_id, disputed_at")
      .not("disputed_at", "is", null)
      .order("disputed_at", { ascending: false })
      .limit(200),
    db.from("policy_settings").select("low_rating_max").eq("id", 1).single(),
    listFlaggedSenders(db, now),
  ]);
  const lowMax = lowSetting.data?.low_rating_max ?? 2;
  const { data: low } = await db
    .from("ratings")
    .select("id, ratee_id, rater_id, stars, comment, created_at")
    .lte("stars", lowMax)
    .is("reviewed_at", null)
    .order("created_at", { ascending: false })
    .limit(200);

  const ids = new Set<string>();
  for (const a of alerts.data ?? []) ids.add(a.user_id);
  for (const r of reports.data ?? []) {
    ids.add(r.reporter_id);
    ids.add(r.reported_user_id);
  }
  for (const b of disputes.data ?? []) ids.add(b.passenger_id);
  for (const r of low ?? []) {
    ids.add(r.ratee_id);
  }
  const { data: names } = ids.size
    ? await db
        .from("profiles")
        .select("id, first_name, last_name")
        .in("id", [...ids])
    : { data: [] as NameRow[] };
  const profiles = (names ?? []) as NameRow[];
  const disputed = new Set((disputes.data ?? []).map((b) => b.id));

  const items: QueueItem[] = [];
  for (const a of alerts.data ?? []) {
    items.push({
      kind: "alert",
      id: a.id,
      userName: nameOf(profiles, a.user_id),
      summary: a.note ? `Emergency alert: ${a.note}` : "Emergency alert",
      createdAt: new Date(a.created_at),
    });
  }
  for (const r of reports.data ?? []) {
    if (r.is_dispute && r.booking_id && disputed.has(r.booking_id)) continue; // shown as the dispute
    items.push({
      kind: "report",
      id: r.id,
      userName: nameOf(profiles, r.reported_user_id),
      summary: `Reported by ${nameOf(profiles, r.reporter_id)}: ${r.reason.replace(/_/g, " ")}${r.details ? ` - ${r.details}` : ""}`,
      createdAt: new Date(r.created_at),
    });
  }
  for (const b of disputes.data ?? []) {
    const rep = (reports.data ?? []).find(
      (r) => r.booking_id === b.id && r.is_dispute,
    );
    items.push({
      kind: "dispute",
      id: b.id,
      userName: nameOf(profiles, b.passenger_id),
      summary: `Ride dispute${rep?.details ? `: ${rep.details}` : ""}`,
      createdAt: new Date(b.disputed_at as string),
    });
  }
  for (const r of low ?? []) {
    items.push({
      kind: "low_rating",
      id: r.id,
      userName: nameOf(profiles, r.ratee_id),
      summary: `${r.stars} star${r.stars === 1 ? "" : "s"}${r.comment ? `: ${r.comment}` : ""}`,
      createdAt: new Date(r.created_at),
    });
  }
  for (const f of flags) {
    items.push({
      kind: "chat_flags",
      id: f.userId,
      userName: f.name,
      summary: `${f.count} flagged chat messages in 7 days`,
      createdAt: f.lastAt,
    });
  }
  return items.sort(
    (a, b) =>
      Number(b.kind === "alert") - Number(a.kind === "alert") ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
}

async function adminOk(db: SupabaseClient, adminId: string): Promise<boolean> {
  try {
    await assertAdmin(db as never, adminId);
    return true;
  } catch (e) {
    if (e instanceof NotAdminError) return false;
    throw e;
  }
}

/** Closes an open report with a note. */
export async function resolveReport(
  deps: { db: SupabaseClient; now?: () => Date },
  adminId: string,
  reportId: string,
  note: string,
): Promise<{ ok: boolean }> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!(await adminOk(db, adminId))) return { ok: false };
  const text = String(note ?? "").trim();
  if (text.length < 3 || text.length > 500) return { ok: false };
  const { data } = await db
    .from("reports")
    .update({
      status: "resolved",
      resolution: text,
      resolved_by: adminId,
      resolved_at: now.toISOString(),
    })
    .eq("id", reportId)
    .eq("status", "open")
    .eq("is_dispute", false)
    .select("id");
  if (!data || data.length === 0) return { ok: false };
  const { error } = await db.from("admin_audit_log").insert({
    admin_id: adminId,
    action: "report_resolved",
    target_id: reportId,
    details: { note: text },
  });
  return { ok: !error };
}

/** Takes a low rating off the queue once an admin has looked at it. */
export async function reviewRating(
  deps: { db: SupabaseClient; now?: () => Date },
  adminId: string,
  ratingId: string,
): Promise<{ ok: boolean }> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!(await adminOk(db, adminId))) return { ok: false };
  const { data } = await db
    .from("ratings")
    .update({ reviewed_at: now.toISOString() })
    .eq("id", ratingId)
    .is("reviewed_at", null)
    .select("id");
  if (!data || data.length === 0) return { ok: false };
  const { error } = await db.from("admin_audit_log").insert({
    admin_id: adminId,
    action: "rating_reviewed",
    target_id: ratingId,
    details: {},
  });
  return { ok: !error };
}
