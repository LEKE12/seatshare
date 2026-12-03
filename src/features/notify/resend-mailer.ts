import 'server-only';
import type { Mailer } from './mailer';

export const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
export const RESEND_TIMEOUT_MS = 15_000;

/**
 * Real email through Resend. A failure throws a plain Error('email not sent'): the Mailer contract is that send rejects
 * when the email did not go, and every caller (company join codes, invites) maps that to its own generic message.
 * Logs only the endpoint and status, never the key, the address or Resend's error text.
 */
export class ResendMailer implements Mailer {
  private readonly apiKey: string;
  private readonly from: string;

  constructor(opts: { apiKey: string; from: string }) {
    this.apiKey = opts.apiKey;
    this.from = opts.from;
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    let res: Response;
    try {
      res = await fetch(RESEND_EMAILS_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: this.from, to, subject, text }),
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch (e) {
      console.warn(`resend POST /emails: ${e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network error'}`);
      throw new Error('email not sent');
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const id = body !== null && typeof body === 'object' ? (body as { id?: unknown }).id : undefined;
    if (!res.ok || typeof id !== 'string') {
      console.warn(`resend POST /emails: HTTP ${res.status}${res.ok ? ' (malformed body)' : ''}`);
      throw new Error('email not sent');
    }
  }
}
