import { redirect } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { messageForCode } from '@/features/driver/messages';
import { getApplication } from '@/features/driver/application';
import { NIGERIAN_BANKS } from '@/features/driver/banks';
import { submitBank, submitDocument, submitForReview, submitLicence, submitVehicle } from '@/features/driver/actions';

const DOCS = [
  { kind: 'vehicle_front', label: 'Car front photo', pdf: false },
  { kind: 'vehicle_back', label: 'Car back photo', pdf: false },
  { kind: 'vehicle_interior', label: 'Car interior photo', pdf: false },
  { kind: 'vehicle_papers', label: 'Vehicle papers', pdf: true },
  { kind: 'insurance', label: 'Insurance', pdf: true },
] as const;

const input = 'mt-1 w-full rounded border border-gray-300 p-2';
const button = 'mt-3 rounded bg-black px-4 py-2 text-white';

function Section({ id, title, done, error, saved, children }: {
  id: string; title: string; done: boolean; error?: string; saved: boolean; children: React.ReactNode;
}) {
  return (
    <section id={id} className="mt-6 rounded border border-gray-200 p-4">
      <h2 className="flex items-center justify-between text-lg font-medium">
        {title}
        <span className={done ? 'text-sm text-green-700' : 'text-sm text-gray-500'}>{done ? 'Done' : 'Not done'}</span>
      </h2>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {saved && !error && <p role="status" className="mt-2 text-green-700">Saved.</p>}
      {children}
    </section>
  );
}

export default async function ApplyPage({ searchParams }: { searchParams: Promise<{ error?: string; section?: string; saved?: string }> }) {
  const { userId } = await requireVerified();
  const sp = await searchParams;
  const app = await getApplication(createAdminSupabase(), userId);
  if (app?.status === 'submitted' || app?.status === 'approved') redirect('/driver/status');

  const err = (s: string) => (sp.section === s ? messageForCode(sp.error) : undefined);
  const saved = (s: string) => sp.saved === s;
  const have = new Set(app?.documents.map((d) => d.kind));

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Become a driver</h1>
      {app?.rejectionReason && (app.status === 'rejected' || app.status === 'draft') && (
        <p className="mt-2 text-gray-700">
          Reviewer note: {app.rejectionReason}. Update this, then submit again.
        </p>
      )}

      <Section id="licence" title="1. Driver's licence" done={!!app?.licenceVerifiedAt} error={err('licence')} saved={saved('licence')}>
        <form action={submitLicence}>
          <label className="mt-2 block">Licence number
            <input name="licenceNumber" required defaultValue={app?.licenceNumber ?? ''} autoCapitalize="characters" className={input} />
          </label>
          <button className={button}>Check licence</button>
        </form>
      </Section>

      <Section id="vehicle" title="2. Vehicle" done={!!app?.plate} error={err('vehicle')} saved={saved('vehicle')}>
        <p className="mt-2 text-gray-700">
          You must own this car and drive it yourself. The owner name on your vehicle papers must match your NIN name.
        </p>
        <form action={submitVehicle}>
          <label className="mt-2 block">Plate number
            <input name="plate" required defaultValue={app?.plate ?? ''} autoCapitalize="characters" className={input} />
          </label>
          <label className="mt-2 block">Make
            <input name="make" required defaultValue={app?.make ?? ''} className={input} />
          </label>
          <label className="mt-2 block">Model
            <input name="model" required defaultValue={app?.model ?? ''} className={input} />
          </label>
          <label className="mt-2 block">Colour
            <input name="colour" required defaultValue={app?.colour ?? ''} className={input} />
          </label>
          <label className="mt-2 block">Year
            <input name="year" type="number" inputMode="numeric" required defaultValue={app?.year ?? ''} className={input} />
          </label>
          <label className="mt-2 block">Seats (including driver)
            <input name="seats" type="number" inputMode="numeric" min={4} max={8} required defaultValue={app?.seats ?? ''} className={input} />
          </label>
          <button className={button}>Save vehicle</button>
        </form>
      </Section>

      <Section id="documents" title="3. Documents" done={DOCS.every((d) => have.has(d.kind))} error={err('documents')} saved={saved('documents')}>
        {DOCS.map((d) => (
          <form key={d.kind} action={submitDocument} className="mt-3 border-t border-gray-100 pt-3">
            <input type="hidden" name="kind" value={d.kind} />
            <label className="block">
              {d.label} <span className={have.has(d.kind) ? 'text-green-700' : 'text-gray-500'}>({have.has(d.kind) ? 'uploaded' : 'missing'})</span>
              <input name="file" type="file" required accept={d.pdf ? 'image/jpeg,image/png,image/webp,application/pdf' : 'image/jpeg,image/png,image/webp'} className={input} />
            </label>
            <button className="mt-2 rounded border border-gray-400 px-3 py-1">{have.has(d.kind) ? 'Replace' : 'Upload'}</button>
          </form>
        ))}
      </Section>

      <Section id="bank" title="4. Bank account" done={!!app?.bankVerifiedAt} error={err('bank')} saved={saved('bank')}>
        <p className="mt-2 text-gray-700">Payouts go here. The account must be in your own name.</p>
        {app?.bankAccountName && <p className="mt-1">Verified: {app.bankAccountName}</p>}
        <form action={submitBank}>
          <label className="mt-2 block">Bank
            <select name="bankCode" required defaultValue={app?.bankCode ?? ''} className={input}>
              <option value="" disabled>Choose bank</option>
              {NIGERIAN_BANKS.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
            </select>
          </label>
          <label className="mt-2 block">Account number
            <input name="accountNumber" required inputMode="numeric" pattern="\d{10}" maxLength={10} className={input} />
          </label>
          <button className={button}>Check account</button>
        </form>
      </Section>

      <Section id="submit" title="5. Submit" done={false} error={err('submit')} saved={false}>
        <p className="mt-2 text-gray-700">We review applications within 2 working days.</p>
        <form action={submitForReview}>
          <button className={button}>Submit application</button>
        </form>
      </Section>
    </main>
  );
}
