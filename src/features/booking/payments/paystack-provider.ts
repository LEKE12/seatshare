import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import type { PaymentProvider } from './provider';
import { asRecord, kobo, notFound, paystackRequest, rejected, succeeded } from './paystack-http';

/** Paystack transfer recipient codes, cached per bank account so a recipient is created once. */
export interface RecipientCache {
  get(bankCode: string, accountNumber: string): Promise<string | null>;
  set(bankCode: string, accountNumber: string, recipientCode: string): Promise<void>;
}

/**
 * The cache in driver_applications.paystack_recipient_code. Reads go straight to the table (service role); writes go
 * through set_paystack_recipient, which only stores a code on a row that still has these bank details. A trigger clears
 * the code whenever a driver's bank details change.
 */
export function dbRecipientCache(db: SupabaseClient): RecipientCache {
  return {
    async get(bankCode, accountNumber) {
      const { data, error } = await db
        .from('driver_applications')
        .select('paystack_recipient_code')
        .eq('bank_code', bankCode)
        .eq('bank_account_number', accountNumber)
        .not('paystack_recipient_code', 'is', null)
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.paystack_recipient_code as string | undefined) ?? null;
    },
    async set(bankCode, accountNumber, recipientCode) {
      const { error } = await db.rpc('set_paystack_recipient', {
        p_bank_code: bankCode,
        p_account_number: accountNumber,
        p_recipient_code: recipientCode,
      });
      if (error) throw new Error(error.message);
    },
  };
}

/** The user's auth email (service role), if they have one. Phone sign-up users normally do not. */
export function authEmailLookup(db: SupabaseClient): (userId: string) => Promise<string | null> {
  return async (userId) => {
    const { data, error } = await db.auth.admin.getUserById(userId);
    if (error) throw new Error(error.message);
    return data.user?.email || null;
  };
}

/**
 * Paystack requires an email; users without one get a stable per-user placeholder on our own domain (the APP_URL host),
 * so receipts Paystack sends to it can only reach a domain the owner controls. Local or bare hosts use the reserved
 * .invalid TLD, which no one can register.
 */
export function placeholderEmail(passengerId: string, appUrl: string = env.APP_URL): string {
  let host = '';
  try {
    host = new URL(appUrl).hostname.toLowerCase();
  } catch {
    host = '';
  }
  const local = !host.includes('.') || host === 'localhost' || host.endsWith('.localhost')
    || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
  return `p${passengerId.slice(0, 12)}@pay.${local ? 'seatshare.invalid' : host}`;
}

/** Paystack refunds created this long before our claim still count as that claim's (clock skew, slow insert). */
const LOOKUP_SLACK_MS = 60_000;
const REFUND_LIST_PAGE_SIZE = 100;
const REFUND_LIST_MAX_PAGES = 5;
/**
 * A Paystack refund status as a lookup answer. Only `processed` and `failed` are final; everything else, including
 * `needs-attention` (Paystack waits on the merchant, e.g. for a non-card refund) and statuses we do not know, is pending.
 * A pending refund is never re-sent, and after 2 days it shows in /admin/money "Needs attention".
 */
function refundStatus(s: unknown): 'success' | 'pending' | 'failed' {
  return s === 'processed' ? 'success' : s === 'failed' ? 'failed' : 'pending';
}
const TRANSFER_ACCEPTED = new Set(['success', 'pending', 'otp', 'queued', 'received', 'processing']);
const TRANSFER_FAILED = new Set(['failed', 'reversed', 'abandoned', 'rejected', 'blocked']);

class PaystackUnavailableError extends Error {
  constructor(endpoint: string) {
    super(`Paystack ${endpoint} gave no usable answer`);
    this.name = 'PaystackUnavailableError';
  }
}

/**
 * Real payments through Paystack (https://api.paystack.co). Amounts are kobo, as Paystack expects for NGN.
 * Every failure maps to the interface's failure value. Unknown outcomes on money-moving calls (timeout, 5xx, malformed
 * body) map to 'pending' so the claim stays put and the re-drive asks first. initializeCharge has no failure value, so
 * it throws a plain error (start-booking releases the hold); the lookup* calls throw a plain error when Paystack gives
 * no usable answer: the job then waits and asks again later (an outage uses no retry attempt), because 'not_found'
 * would re-send.
 */
export class PaystackPaymentProvider implements PaymentProvider {
  readonly name = 'paystack';
  private readonly secretKey: string;
  private readonly recipients: RecipientCache;
  private readonly emailFor?: (userId: string) => Promise<string | null>;

  constructor(opts: { secretKey: string; recipients: RecipientCache; emailFor?: (userId: string) => Promise<string | null> }) {
    this.secretKey = opts.secretKey;
    this.recipients = opts.recipients;
    this.emailFor = opts.emailFor;
  }

  /** The user's email when the lookup finds one; the placeholder when there is none or the lookup fails. */
  private async email(userId: string): Promise<string> {
    try {
      const found = await this.emailFor?.(userId);
      if (found && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(found)) return found;
    } catch {
      // Fall back to the placeholder: a missing email must never block a payment.
    }
    return placeholderEmail(userId);
  }

  private call(method: 'GET' | 'POST', path: string, label: string, body?: Record<string, unknown>) {
    return paystackRequest(this.secretKey, method, path, label, body);
  }

  async initializeCharge(input: {
    reference: string;
    amountKobo: number;
    passengerId: string;
    callbackUrl: string;
  }): Promise<{ authorizationUrl: string }> {
    const r = await this.call('POST', '/transaction/initialize', 'POST /transaction/initialize', {
      email: await this.email(input.passengerId),
      amount: input.amountKobo,
      reference: input.reference,
      callback_url: input.callbackUrl,
      currency: 'NGN',
      channels: ['card', 'bank', 'ussd', 'bank_transfer'],
    });
    const url = succeeded(r) ? asRecord(r.body.data)?.authorization_url : undefined;
    if (typeof url !== 'string' || !url.startsWith('https://')) throw new PaystackUnavailableError('POST /transaction/initialize');
    return { authorizationUrl: url };
  }

  async verifyCharge(reference: string): ReturnType<PaymentProvider['verifyCharge']> {
    const r = await this.call('GET', `/transaction/verify/${encodeURIComponent(reference)}`, 'GET /transaction/verify');
    if (notFound(r)) return { status: 'not_found' };
    const data = succeeded(r) ? asRecord(r.body.data) : null;
    const amount = kobo(data?.amount);
    // Anything we cannot read is "not paid yet": confirmPayment changes nothing and a later check retries.
    if (!data || amount === null || (data.reference !== undefined && data.reference !== reference)) {
      return { status: 'pending', amountKobo: 0 };
    }
    if (data.status === 'success') return { status: 'success', amountKobo: amount };
    if (data.status === 'failed') return { status: 'failed', amountKobo: amount };
    return { status: 'pending', amountKobo: amount };
  }

  async refund(input: { reference: string; amountKobo: number; refundRef: string }): ReturnType<PaymentProvider['refund']> {
    const r = await this.call('POST', '/refund', 'POST /refund', { transaction: input.reference, amount: input.amountKobo });
    if (rejected(r)) return { status: 'failed' };
    const data = succeeded(r) ? asRecord(r.body.data) : null;
    if (!data) return { status: 'pending' };
    const providerRef = data.id === undefined || data.id === null ? undefined : String(data.id);
    // Paystack accepted the refund: pending/processing finish on their side, and lookupRefund can see them later.
    if (data.status === 'pending' || data.status === 'processing' || data.status === 'processed') {
      return { status: 'success', providerRef };
    }
    if (data.status === 'failed') return { status: 'failed', providerRef };
    return { status: 'pending', providerRef };
  }

  async lookupRefund(input: {
    reference: string;
    refundRef: string;
    amountKobo: number;
    claimedAt: Date;
    providerRef?: string;
  }): ReturnType<PaymentProvider['lookupRefund']> {
    // Each refund must be tied to this transaction by its own fields, so a refund for another transaction can never
    // match even if Paystack ignored the list filter. Refunds carry the transaction's id, so look it up first.
    const v = await this.call('GET', `/transaction/verify/${encodeURIComponent(input.reference)}`, 'GET /transaction/verify');
    if (notFound(v)) return input.providerRef ? { status: 'pending', providerRef: input.providerRef } : { status: 'not_found' };
    const txId = succeeded(v) ? asRecord(v.body.data)?.id : undefined;
    if (typeof txId !== 'number' && typeof txId !== 'string') throw new PaystackUnavailableError('GET /transaction/verify');
    const ours = (x: Record<string, unknown>): boolean => {
      if (x.transaction_reference === input.reference) return true;
      const tx = x.transaction;
      if (typeof tx === 'number' || typeof tx === 'string') return String(tx) === String(txId);
      const t = asRecord(tx);
      return !!t && (t.reference === input.reference || (t.id !== undefined && t.id !== null && String(t.id) === String(txId)));
    };
    const idOf = (x: Record<string, unknown>) => (x.id === undefined || x.id === null ? undefined : String(x.id));

    // With our stored Paystack refund id, answer for exactly that refund. We hold Paystack's own id, so a refund that
    // cannot be read, or that does not tie to this transaction, is never proof it did not happen: wait, not re-send.
    if (input.providerRef) {
      const r = await this.call('GET', `/refund/${encodeURIComponent(input.providerRef)}`, 'GET /refund/:id');
      const own = succeeded(r) ? asRecord(r.body.data) : null;
      if (!own) {
        if (notFound(r)) return { status: 'pending', providerRef: input.providerRef };
        throw new PaystackUnavailableError('GET /refund/:id');
      }
      if (!ours(own) || idOf(own) !== input.providerRef) return { status: 'pending', providerRef: input.providerRef };
      return { status: refundStatus(own.status), providerRef: input.providerRef };
    }

    // Otherwise list the transaction's refunds, 100 a page, at most 5 pages.
    const listed: Array<Record<string, unknown>> = [];
    let complete = false;
    for (let page = 1; page <= REFUND_LIST_MAX_PAGES; page++) {
      const q = `transaction=${encodeURIComponent(input.reference)}&perPage=${REFUND_LIST_PAGE_SIZE}&page=${page}`;
      const r = await this.call('GET', `/refund?${q}`, 'GET /refund');
      const list = succeeded(r) && Array.isArray(r.body.data) ? r.body.data : null;
      if (!list) throw new PaystackUnavailableError('GET /refund');
      for (const x of list) {
        const rec = asRecord(x);
        if (rec) listed.push(rec);
      }
      const pageCount = asRecord((r.body as Record<string, unknown>).meta)?.pageCount;
      const last = typeof pageCount === 'number' && Number.isFinite(pageCount) ? page >= pageCount : list.length < REFUND_LIST_PAGE_SIZE;
      if (last) {
        complete = true;
        break;
      }
    }
    const since = input.claimedAt.getTime() - LOOKUP_SLACK_MS;
    const matches = listed
      .filter(ours)
      .filter((x) => kobo(x.amount) === input.amountKobo)
      .filter((x) => {
        const at = typeof x.createdAt === 'string' ? Date.parse(x.createdAt) : NaN;
        return Number.isFinite(at) && at >= since;
      });
    // Most decisive first: any processed match means the money went back; any in-flight one means do not re-send.
    for (const status of ['success', 'pending', 'failed'] as const) {
      const hit = matches.find((x) => refundStatus(x.status) === status);
      if (hit) return { status, providerRef: idOf(hit) };
    }
    // "Never sent" only when the filter demonstrably worked (every entry is this transaction's) and we saw every page.
    // Otherwise our refund may be further back: re-sending could pay a partial refund twice, so wait instead.
    if (complete && listed.every(ours)) return { status: 'not_found' };
    console.warn(`paystack GET /refund: ${complete ? 'list not filtered by transaction' : 'list longer than the pages read'}; treating as pending`);
    return { status: 'pending' };
  }

  async transfer(input: {
    amountKobo: number;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    transferRef: string;
  }): ReturnType<PaymentProvider['transfer']> {
    let recipient = await this.recipients.get(input.bankCode, input.accountNumber);
    if (!recipient) {
      const rc = await this.call('POST', '/transferrecipient', 'POST /transferrecipient', {
        type: 'nuban',
        name: input.accountName,
        account_number: input.accountNumber,
        bank_code: input.bankCode,
        currency: 'NGN',
      });
      // No money has moved yet: a rejected recipient is a plain failure; an unknown answer is retried by the re-drive.
      if (rejected(rc)) return { status: 'failed', reason: `Paystack refused the bank account (HTTP ${rc.http})` };
      const code = succeeded(rc) ? asRecord(rc.body.data)?.recipient_code : undefined;
      if (typeof code !== 'string' || !code) return { status: 'pending' };
      recipient = code;
      try {
        await this.recipients.set(input.bankCode, input.accountNumber, code);
      } catch (e) {
        console.error('paystack recipient cache write failed:', e instanceof Error ? e.message : e);
      }
    }
    const r = await this.call('POST', '/transfer', 'POST /transfer', {
      source: 'balance',
      amount: input.amountKobo,
      recipient,
      reference: input.transferRef,
      reason: 'SeatShare payout',
    });
    if (rejected(r)) return { status: 'failed', reason: `Paystack rejected the transfer (HTTP ${r.http})` };
    const data = succeeded(r) ? asRecord(r.body.data) : null;
    if (!data || typeof data.status !== 'string') return { status: 'pending' };
    const providerRef = typeof data.transfer_code === 'string' ? data.transfer_code : undefined;
    // Accepted transfers finish on Paystack's side; transfer.* webhooks and lookupTransfer report the end state.
    if (TRANSFER_ACCEPTED.has(data.status)) return { status: 'success', providerRef };
    if (TRANSFER_FAILED.has(data.status)) return { status: 'failed', providerRef, reason: `Transfer ${data.status}` };
    // An unrecognised status is an unknown outcome: leave the payout for the lookupTransfer re-drive.
    return { status: 'pending', providerRef };
  }

  async lookupTransfer(transferRef: string): ReturnType<PaymentProvider['lookupTransfer']> {
    const r = await this.call('GET', `/transfer/verify/${encodeURIComponent(transferRef)}`, 'GET /transfer/verify');
    if (notFound(r)) return { status: 'not_found' };
    const data = succeeded(r) ? asRecord(r.body.data) : null;
    if (!data || typeof data.status !== 'string') throw new PaystackUnavailableError('GET /transfer/verify');
    const providerRef = typeof data.transfer_code === 'string' ? data.transfer_code : undefined;
    if (data.status === 'success') return { status: 'success', providerRef };
    if (TRANSFER_FAILED.has(data.status)) return { status: 'failed', providerRef, reason: `Transfer ${data.status}` };
    return { status: 'pending', providerRef };
  }
}
