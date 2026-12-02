import { redirect } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { rateBand } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { canPostTrips } from '@/features/trips/queries';
import { messageForCode } from '@/features/trips/messages';
import { NewTripForm } from './new-trip-form';

export default async function NewTripPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { userId } = await requireVerified();
  const db = createAdminSupabase();
  const can = await canPostTrips(db, userId);
  if (!can.ok) redirect('/drive');
  const settings = await getPricingSettings(db);
  const { minKobo, maxKobo } = rateBand(settings);
  const sp = await searchParams;

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Post a trip</h1>
      {sp.error && messageForCode(sp.error) && <p role="alert" className="mt-2 text-red-700">{messageForCode(sp.error)}</p>}
      <NewTripForm
        maxSeats={can.vehicleSeats - 1}
        isFemale={can.gender === 'female'}
        band={{ minKobo, maxKobo, suggestedKobo: settings.ratePerKmKobo }}
      />
    </main>
  );
}
