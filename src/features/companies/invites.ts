import 'server-only';
import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Mailer } from '@/features/notify/mailer';
import { env } from '@/lib/env';
import { EMAIL_PATTERN, joinedResult, joinMessageForError, sha256 } from './join';
import { getMembership } from './queries';
import { M } from './messages';

export const MAX_INVITES = 50;

type Deps = { db: SupabaseClient; now?: () => Date };

/** 32 random bytes as base64url (43 characters). */
export const newInviteToken = (): string => randomBytes(32).toString('base64url');

export async function inviteStaff(
  deps: Deps & { mailer: Mailer; appUrl?: string }, adminId: string, emails: string[],
): Promise<{ ok: true; sent: number } | { ok: false; message: string }> {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (list.length === 0 || list.length > MAX_INVITES) return { ok: false, message: M.badInviteList };
  if (list.some((e) => !EMAIL_PATTERN.test(e))) return { ok: false, message: M.badEmail };
  const m = await getMembership(deps.db, adminId);
  if (!m || m.role !== 'admin') return { ok: false, message: M.notAdmin };
  const { data: p } = await deps.db.from('profiles').select('first_name, last_name').eq('id', adminId).single();
  const inviter = [p?.first_name, p?.last_name ? `${p.last_name.charAt(0)}.` : null].filter(Boolean).join(' ') || 'A colleague';
  const now = (deps.now ?? (() => new Date()))();
  const base = (deps.appUrl ?? env.APP_URL).replace(/\/+$/, '');
  let sent = 0;
  for (const email of list) {
    const token = newInviteToken();
    const { error } = await deps.db.rpc('create_invite', {
      p_admin: adminId, p_email: email, p_token_hash: sha256(token), p_now: now.toISOString(),
    });
    if (error) return { ok: false, message: joinMessageForError(error.message) };
    try {
      await deps.mailer.send(
        email,
        `Join ${m.companyName} on SeatShare`,
        `${inviter} invited you to ${m.companyName}'s ride group: ${base}/join/${token}`,
      );
    } catch {
      return { ok: false, message: M.generic };
    }
    sent += 1;
  }
  return { ok: true, sent };
}

export async function acceptInvite(
  deps: Deps, userId: string, token: string,
): Promise<{ ok: true; companyName: string } | { ok: false; message: string }> {
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await deps.db.rpc('accept_invite', {
    p_user: userId, p_token_hash: sha256(token.trim()), p_now: now.toISOString(),
  });
  if (error) return { ok: false, message: joinMessageForError(error.message) };
  return joinedResult(deps.db, data as string | null);
}

/** The company name for a still-usable invite link, or null (the link page shows it before the user accepts). */
export async function previewInvite(db: SupabaseClient, token: string, now = new Date()): Promise<string | null> {
  const { data } = await db
    .from('company_invites')
    .select('expires_at, accepted_at, companies!inner(name, status)')
    .eq('token_hash', sha256(token))
    .eq('companies.status', 'active')
    .maybeSingle();
  if (!data || data.accepted_at || new Date(data.expires_at) <= now) return null;
  return (data.companies as unknown as { name: string }).name;
}
