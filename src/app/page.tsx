import Link from 'next/link';
import { Button, Card, Chip, fieldClass, IconCheck, IconShield, IconTicket, labelClass } from '@/components/ui';
import { listMyBookings } from '@/features/booking/my-bookings';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { lagosDate, lagosDateLabel, lagosTime } from '@/lib/time/lagos';
import { PlacePicker } from './search/place-picker';

export default async function Home() {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id ?? null;
  const now = new Date();
  const next = userId
    ? (await listMyBookings(createAdminSupabase(), userId, ['confirmed', 'requested'])).find((b) => b.pickupAt > now)
    : undefined;

  return (
    <main className="mx-auto w-full max-w-md px-4 pb-6">
      <section className="-mx-4 bg-brand px-5 pb-16 pt-6 text-white">
        <h1 className="text-[25px] font-bold leading-tight tracking-tight">
          Share the ride. Split the cost.
        </h1>
        <p className="mt-2 text-sm text-white/85">
          Verified drivers and passengers going your way across Lagos.
        </p>
        {!userId && (
          <Button href="/login" variant="accent" className="mt-4">
            Log in / Sign up
          </Button>
        )}
      </section>

      <Card as="section" className="relative z-10 -mt-12 shadow-sm">
        <form method="get" action="/search" className="space-y-4">
          <PlacePicker label="From" name="from" initial={null} />
          <PlacePicker label="To" name="to" initial={null} />
          <label className="block">
            <span className={labelClass}>Date</span>
            <input name="date" type="date" defaultValue={lagosDate(now)} required className={fieldClass} />
          </label>
          <button type="submit" className="inline-flex w-full items-center justify-center rounded-xl bg-brand px-4 py-3 text-[15px] font-semibold text-white">
            Find a ride
          </button>
        </form>
      </Card>

      {next && (
        <section className="mt-6">
          <h2 className="mb-2 text-base font-bold">Your next ride</h2>
          <Link href={`/rides/${next.id}`} className="block">
            <Card>
              <div className="flex items-center justify-between gap-2">
                <b>{lagosDateLabel(next.pickupAt)} · {lagosTime(next.pickupAt)}</b>
                <Chip tone={next.status === 'confirmed' ? 'brand' : 'accent'}>
                  {next.status === 'confirmed' ? 'Confirmed' : 'Requested'}
                </Chip>
              </div>
              <p className="mt-1 break-words text-sm text-muted">
                {next.pickupName} → {next.dropoffName}
                {next.driverName ? ` · with ${next.driverName}` : ''}
              </p>
            </Card>
          </Link>
        </section>
      )}

      <section className="mt-6">
        <h2 className="mb-2 text-base font-bold">Why SeatShare</h2>
        <div className="flex gap-2">
          {[
            { icon: <IconCheck className="h-5 w-5 text-brand" />, title: 'Everyone verified', sub: 'ID checked' },
            { icon: <IconTicket className="h-5 w-5 text-brand" />, title: 'Below bus fare', sub: 'Fair per-km price' },
            { icon: <IconShield className="h-5 w-5 text-brand" />, title: 'Live sharing and SOS', sub: 'Safety built in' },
          ].map((c) => (
            <Card key={c.title} className="min-w-0 flex-1 !p-2.5 text-[12.5px]">
              {c.icon}
              <p className="mt-1 font-bold">{c.title}</p>
              <p className="text-muted">{c.sub}</p>
            </Card>
          ))}
        </div>
      </section>
    </main>
  );
}
