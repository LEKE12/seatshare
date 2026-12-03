import { redirect } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { rateBand } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { getMembership } from '@/features/companies/queries';
import { canPostTrips } from '@/features/trips/queries';
import { messageForCode } from '@/features/trips/messages';
import { PageHeader } from '@/components/ui';
import { NewTripForm } from './new-trip-form';

export default async function NewTripPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { userId } = await requireVerified();
  const db = createAdminSupabase();
  const can = await canPostTrips(db, userId);
  if (!can.ok) redirect('/drive');
  const settings = await getPricingSettings(db);
  const { minKobo, maxKobo } = rateBand(settings);
  const sp = await searchParams;
  const membership = await getMembership(db, userId);

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title="Offer a ride" back={{ href: '/drive', label: 'Your trips' }} />
      {sp.error && messageForCode(sp.error) && <p role="alert" className="mb-3 text-sm font-semibold text-danger">{messageForCode(sp.error)}</p>}
      <NewTripForm
        maxSeats={can.vehicleSeats - 1}
        isFemale={can.gender === 'female'}
        companyName={membership?.companyName ?? null}
        band={{ minKobo, maxKobo, suggestedKobo: settings.ratePerKmKobo }}
      />
    </main>
  );
}
