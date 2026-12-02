'use server';

import { redirect } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getIdentityProvider } from '@/features/identity/get-provider';
import { codeForMessage } from './messages';
import { getBankResolver } from './bank-resolver';
import { saveBankAccount, saveDocument, saveLicence, saveVehicle, submitApplication, type StepResult } from './application';

const DOCUMENT_KINDS = ['vehicle_front', 'vehicle_back', 'vehicle_interior', 'vehicle_papers', 'insurance'] as const;

const deps = () => ({ db: createAdminSupabase(), provider: getIdentityProvider(), banks: getBankResolver() });
const text = (f: FormData, k: string) => String(f.get(k) ?? '');

// Forms post straight to these actions (no client JS); the outcome comes back as a query string.
function done(result: StepResult, section: string, to = '/driver/apply'): never {
  const q = result.ok ? `saved=${section}` : `error=${codeForMessage(result.message)}&section=${section}`;
  redirect(`${to}?${q}#${section}`);
}

export async function submitLicence(formData: FormData): Promise<void> {
  const { userId } = await requireVerified();
  done(await saveLicence(deps(), userId, { licenceNumber: text(formData, 'licenceNumber') }), 'licence');
}

export async function submitVehicle(formData: FormData): Promise<void> {
  const { userId } = await requireVerified();
  const result = await saveVehicle(deps(), userId, {
    plate: text(formData, 'plate'),
    make: text(formData, 'make'),
    model: text(formData, 'model'),
    colour: text(formData, 'colour'),
    year: Number(text(formData, 'year')),
    seats: Number(text(formData, 'seats')),
  });
  done(result, 'vehicle');
}

export async function submitDocument(formData: FormData): Promise<void> {
  const { userId } = await requireVerified();
  const kind = DOCUMENT_KINDS.find((k) => k === text(formData, 'kind'));
  const file = formData.get('file');
  if (!kind || !(file instanceof File) || file.size === 0) {
    done({ ok: false, message: 'Please choose a file.' }, 'documents');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  done(await saveDocument(deps(), userId, kind, { bytes, contentType: file.type }), 'documents');
}

export async function submitBank(formData: FormData): Promise<void> {
  const { userId } = await requireVerified();
  done(await saveBankAccount(deps(), userId, {
    bankCode: text(formData, 'bankCode'), accountNumber: text(formData, 'accountNumber'),
  }), 'bank');
}

export async function submitForReview(): Promise<void> {
  const { userId } = await requireVerified();
  const result = await submitApplication(deps(), userId);
  if (result.ok) redirect('/driver/status');
  done(result, 'submit');
}
