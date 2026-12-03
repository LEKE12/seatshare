import 'server-only';
import type { Gender, IdentityProvider, LicenceResult, NinResult } from './provider';

const TIMEOUT_MS = 15_000;
const NIN_PATH = '/identitypass/verification/nin_w_face';
const LICENCE_PATH = '/identitypass/verification/drivers_license';
// Replies about the account (funds, credentials, limits), not about the person: never report these as "not found".
const ACCOUNT_PROBLEM = /insufficient|balance|wallet|unauthori[sz]ed|forbidden|api.?key|app.?id|credential|limit|suspend/i;

type Reply = { http: number; body: Record<string, unknown> };

const rec = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Accepts YYYY-MM-DD, DD-MM-YYYY and DD/MM/YYYY (with an optional time suffix); returns a real calendar date as YYYY-MM-DD. */
function isoDate(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  let y: string, m: string, d: string;
  let hit = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(s);
  if (hit) [, y, m, d] = hit;
  else if ((hit = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(s))) [, d, m, y] = hit;
  else return null;
  const t = new Date(Date.UTC(+y, +m - 1, +d));
  if (t.getUTCFullYear() !== +y || t.getUTCMonth() !== +m - 1 || t.getUTCDate() !== +d) return null;
  return `${y}-${m}-${d}`;
}

function gender(v: unknown): Gender | null {
  const s = str(v)?.toLowerCase();
  if (s === 'm' || s === 'male') return 'male';
  if (s === 'f' || s === 'female') return 'female';
  return null;
}

function confidence(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

export class PremblyIdentityProvider implements IdentityProvider {
  readonly name = 'prembly';
  private readonly baseUrl: string;

  constructor(private readonly cfg: { apiKey: string; appId: string; baseUrl?: string }) {
    this.baseUrl = (cfg.baseUrl ?? 'https://api.prembly.com').replace(/\/+$/, '');
  }

  /** Never throws. Logs the endpoint and status only (never the body or request: they hold personal data). */
  private async post(path: string, payload: Record<string, string>): Promise<Reply | null> {
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.cfg.apiKey, 'app-id': this.cfg.appId },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) console.warn(`[prembly] ${path} responded ${res.status}`);
      let body: Record<string, unknown> = {};
      try {
        body = rec(await res.json()) ?? {};
      } catch {
        if (res.ok) {
          console.warn(`[prembly] ${path} returned an unreadable body`);
          return null;
        }
      }
      return { http: res.status, body };
    } catch (e) {
      console.warn(`[prembly] ${path} request failed (${e instanceof Error ? e.name : 'error'})`);
      return null;
    }
  }

  /** null = a usable success body; otherwise the failure to return. */
  private failure(r: Reply | null): 'not_found' | 'provider_error' | null {
    if (!r || r.http >= 500 || r.http === 401 || r.http === 403 || r.http === 429) return 'provider_error';
    if (r.http < 400 && r.body.status !== false) return null;
    const notice = `${str(r.body.detail) ?? ''} ${str(r.body.message) ?? ''}`;
    if (ACCOUNT_PROBLEM.test(notice)) return 'provider_error';
    // Prembly answers an unknown NIN or licence with status:false (HTTP 200, 400 or 404).
    return r.http < 400 || r.http === 400 || r.http === 404 ? 'not_found' : 'provider_error';
  }

  async verifyNinWithSelfie(input: { nin: string; selfie: Uint8Array }): Promise<NinResult> {
    const r = await this.post(NIN_PATH, { number: input.nin, image: Buffer.from(input.selfie).toString('base64') });
    const bad = this.failure(r);
    if (bad) return { ok: false, reason: bad };
    const data = rec(r!.body.nin_data);
    const face = rec(r!.body.face_data);
    if (!data || !face) return { ok: false, reason: 'provider_error' };
    if (face.status === false) return { ok: false, reason: 'selfie_mismatch' };
    const firstName = str(data.firstname);
    const lastName = str(data.surname);
    const dateOfBirth = isoDate(data.birthdate);
    const g = gender(data.gender);
    const photoMatchScore = confidence(face.confidence);
    if (face.status !== true || !firstName || !lastName || !dateOfBirth || !g || photoMatchScore === null) {
      return { ok: false, reason: 'provider_error' };
    }
    return { ok: true, firstName, lastName, dateOfBirth, gender: g, photoMatchScore };
  }

  async verifyDriversLicence(input: { licenceNumber: string; dateOfBirth: string }): Promise<LicenceResult> {
    const r = await this.post(LICENCE_PATH, { number: input.licenceNumber, dob: input.dateOfBirth });
    const bad = this.failure(r);
    if (bad) return { ok: false, reason: bad };
    const data = rec(r!.body.data);
    if (!data) return { ok: false, reason: 'provider_error' };
    const firstName = str(data.firstName);
    const lastName = str(data.lastName);
    const dateOfBirth = isoDate(data.birthDate);
    const expiryDate = isoDate(data.expiryDate);
    if (!firstName || !lastName || !dateOfBirth || !expiryDate) return { ok: false, reason: 'provider_error' };
    return { ok: true, firstName, lastName, dateOfBirth, expiryDate };
  }
}
