// Pure helpers (no server-only) so the guard's decision and its URL code can be unit-tested.
export type AccountStatus = 'active' | 'paused' | 'removed';

export const PAUSED_MESSAGE = 'Your account is paused. Contact support.';

// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
export const NOT_COMPANY_ADMIN_MESSAGE = 'Only company admins can open that page.';
const MESSAGES = [PAUSED_MESSAGE, NOT_COMPANY_ADMIN_MESSAGE] as const;

/** null only for an active account; paused, removed, unknown or missing status all block (fail closed). */
export function accountBlockMessage(status: AccountStatus | null | undefined): string | null {
  return status === 'active' ? null : PAUSED_MESSAGE;
}

export function codeForMessage(message: string): string {
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `e${i === -1 ? 0 : i}`;
}

/** Unknown or tampered codes return undefined. */
export function messageForCode(code: string | undefined): string | undefined {
  const m = /^e(\d{1,2})$/.exec(code ?? '');
  return m ? MESSAGES[Number(m[1])] : undefined;
}

/** Paused users may still answer "Did you ride?" about a trip they took; removed, unknown or missing status never can (fail closed). */
export function mayAnswerRideCheck(status: AccountStatus | null | undefined): boolean {
  return status === 'active' || status === 'paused';
}
