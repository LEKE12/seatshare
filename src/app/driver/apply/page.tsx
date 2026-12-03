import { redirect } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { messageForCode } from '@/features/driver/messages';
import { getApplication } from '@/features/driver/application';
import { NIGERIAN_BANKS } from '@/features/driver/banks';
import { Button, Card, Chip, PageHeader, fieldClass, labelClass } from '@/components/ui';
import { DocumentForm } from './document-form';
import { submitBank, submitForReview, submitLicence, submitVehicle } from '@/features/driver/actions';

const DOCS = [
  { kind: 'vehicle_front', label: 'Car front photo', pdf: false },
  { kind: 'vehicle_back', label: 'Car back photo', pdf: false },
  { kind: 'vehicle_interior', label: 'Car interior photo', pdf: false },
  { kind: 'vehicle_papers', label: 'Vehicle papers', pdf: true },
  { kind: 'insurance', label: 'Insurance', pdf: true },
] as const;

const input = `${fieldClass} mt-1`;

function Section({ id, title, done, error, saved, children }: {
  id: string; title: string; done: boolean; error?: string; saved: boolean; children: React.ReactNode;
}) {
  return (
    <section id={id} className="mt-4 scroll-mt-16">
      <Card>
        <h2 className="flex items-center justify-between gap-2 text-lg font-bold">
          {title}
          <Chip tone={done ? 'brand' : 'muted'}>{done ? 'Done' : 'Not done'}</Chip>
        </h2>
        {error && <p role="alert" className="mt-2 text-sm font-semibold text-danger">{error}</p>}
        {saved && !error && <p role="status" className="mt-2 text-sm font-semibold text-brand">Saved.</p>}
        {children}
      </Card>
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
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Become a driver">Five short steps. We review applications within 2 working days.</PageHeader>
      {app?.rejectionReason && (app.status === 'rejected' || app.status === 'draft') && (
        <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm text-accent-ink">
          Reviewer note: {/[.!?]$/.test(app.rejectionReason) ? app.rejectionReason : `${app.rejectionReason}.`} Update this, then submit again.
        </p>
      )}

      <Section id="licence" title="1. Driver's licence" done={!!app?.licenceVerifiedAt} error={err('licence')} saved={saved('licence')}>
        <form action={submitLicence}>
          <label className={`${labelClass} mt-3`}>Licence number
            <input name="licenceNumber" required defaultValue={app?.licenceNumber ?? ''} autoCapitalize="characters" className={input} />
          </label>
          <div className="mt-4"><Button type="submit" full>Check licence</Button></div>
        </form>
      </Section>

      <Section id="vehicle" title="2. Vehicle" done={!!app?.plate} error={err('vehicle')} saved={saved('vehicle')}>
        <p className="mt-2 text-sm text-muted">
          You must own this car and drive it yourself. The owner name on your vehicle papers must match your NIN name.
        </p>
        <form action={submitVehicle}>
          <label className={`${labelClass} mt-3`}>Plate number
            <input name="plate" required defaultValue={app?.plate ?? ''} autoCapitalize="characters" className={input} />
          </label>
          <label className={`${labelClass} mt-3`}>Make
            <input name="make" required defaultValue={app?.make ?? ''} className={input} />
          </label>
          <label className={`${labelClass} mt-3`}>Model
            <input name="model" required defaultValue={app?.model ?? ''} className={input} />
          </label>
          <label className={`${labelClass} mt-3`}>Colour
            <input name="colour" required defaultValue={app?.colour ?? ''} className={input} />
          </label>
          <label className={`${labelClass} mt-3`}>Year
            <input name="year" type="number" inputMode="numeric" required defaultValue={app?.year ?? ''} className={input} />
          </label>
          <label className={`${labelClass} mt-3`}>Seats (including driver)
            <input name="seats" type="number" inputMode="numeric" min={4} max={8} required defaultValue={app?.seats ?? ''} className={input} />
          </label>
          <div className="mt-4"><Button type="submit" full>Save vehicle</Button></div>
        </form>
      </Section>

      <Section id="documents" title="3. Documents" done={DOCS.every((d) => have.has(d.kind))} error={err('documents')} saved={saved('documents')}>
        {DOCS.map((d) => (
          <DocumentForm key={d.kind} kind={d.kind} label={d.label} pdf={d.pdf} uploaded={have.has(d.kind)} inputClass={input} />
        ))}
      </Section>

      <Section id="bank" title="4. Bank account" done={!!app?.bankVerifiedAt} error={err('bank')} saved={saved('bank')}>
        <p className="mt-2 text-sm text-muted">Payouts go here. The account must be in your own name.</p>
        {app?.bankAccountName && <p className="mt-1 text-sm font-semibold text-brand">Verified: {app.bankAccountName}</p>}
        <form action={submitBank}>
          <label className={`${labelClass} mt-3`}>Bank
            <select name="bankCode" required defaultValue={app?.bankCode ?? ''} className={input}>
              <option value="" disabled>Choose bank</option>
              {NIGERIAN_BANKS.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
            </select>
          </label>
          <label className={`${labelClass} mt-3`}>Account number
            <input name="accountNumber" required inputMode="numeric" pattern="\d{10}" maxLength={10} className={input} />
          </label>
          <div className="mt-4"><Button type="submit" full>Check account</Button></div>
        </form>
      </Section>

      <Section id="submit" title="5. Submit" done={false} error={err('submit')} saved={false}>
        <p className="mt-2 text-sm text-muted">We review applications within 2 working days.</p>
        <form action={submitForReview}>
          <div className="mt-4"><Button type="submit" full>Submit application</Button></div>
        </form>
      </Section>
    </main>
  );
}
