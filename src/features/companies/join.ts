import 'server-only';
import { createHash, randomInt } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Mailer } from '@/features/notify/mailer';
import { M } from './messages';

type Result = { ok: true } | { ok: false; message: string };
type Joined = { ok: true; companyName: string } | { ok: false; message: string };
type Deps = { db: SupabaseClient; now?: () => Date };

export const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Codes and tokens are stored as SHA-256 hex only. */
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

const SQL_TO_MESSAGE: ReadonlyArray<[string, string]> = [
  ['TOO_MANY_CODES', M.tooManyCodes], // before TOO_MANY: it contains that text
  ['BAD_CODE', M.badCode],
  ['DOMAIN_NOT_FOUND', M.noDomain],
  ['TOO_MANY', M.tooMany],
  ['EXPIRED', M.expired],
  ['IN_COMPANY', M.inCompany],
  ['NOT_VERIFIED', M.notVerified],
  ['INVITE_INVALID', M.badInvite],
];

export function joinMessageForError(message: string): string {
  return SQL_TO_MESSAGE.find(([k]) => message.includes(k))?.[1] ?? M.generic;
}

async function companyName(db: SupabaseClient, companyId: string): Promise<string | null> {
  const { data } = await db.from('companies').select('name').eq('id', companyId).maybeSingle();
  return data?.name ?? null;
}

/** Shared tail of every join path: turns the joined company id into the result. */
export async function joinedResult(db: SupabaseClient, companyId: string | null): Promise<Joined> {
  const name = companyId ? await companyName(db, companyId) : null;
  return name ? { ok: true, companyName: name } : { ok: false, message: M.generic };
}

export async function joinWithCode(deps: Deps, userId: string, code: string): Promise<Joined> {
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await deps.db.rpc('join_with_code', { p_user: userId, p_code: code.trim(), p_now: now.toISOString() });
  if (error) return { ok: false, message: joinMessageForError(error.message) };
  return joinedResult(deps.db, data as string | null);
}

/** Six digits from a CSPRNG, leading zeros kept. */
export const newEmailCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

export async function startEmailJoin(deps: Deps & { mailer: Mailer }, userId: string, email: string): Promise<Result> {
  const address = email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(address)) return { ok: false, message: M.badEmail };
  const now = (deps.now ?? (() => new Date()))();
  const code = newEmailCode();
  const { error } = await deps.db.rpc('start_email_join', {
    p_user: userId, p_email: address, p_code_hash: sha256(code), p_now: now.toISOString(),
  });
  if (error) return { ok: false, message: joinMessageForError(error.message) };
  try {
    await deps.mailer.send(address, 'Your SeatShare company code', `Your code is ${code}. It expires in 15 minutes.`);
  } catch {
    return { ok: false, message: M.generic };
  }
  return { ok: true };
}

export async function finishEmailJoin(deps: Deps, userId: string, code: string): Promise<Joined> {
  const digits = code.replace(/\s+/g, '');
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await deps.db.rpc('finish_email_join', {
    p_user: userId, p_code_hash: sha256(digits), p_now: now.toISOString(),
  });
  if (error) return { ok: false, message: joinMessageForError(error.message) };
  // NULL means a wrong (or missing) code; the database has already counted the try.
  if (!data) return { ok: false, message: M.wrongCode };
  return joinedResult(deps.db, data as string);
}
