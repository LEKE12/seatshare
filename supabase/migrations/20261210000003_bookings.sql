-- Bookings: payments, bookings (seat holds), and the atomic hold function.
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  passenger_id uuid not null references public.profiles on delete cascade,
  amount_kobo bigint not null check (amount_kobo > 0),
  provider text not null,
  status text not null default 'initialized' check (status in ('initialized', 'success', 'failed')),
  failure_reason text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments on delete cascade,
  trip_instance_id uuid not null references public.trip_instances on delete cascade,
  passenger_id uuid not null references public.profiles on delete cascade,
  pickup_position int not null,
  dropoff_position int not null,
  segment_m int not null,
  seat_price_kobo bigint not null,
  booking_fee_kobo bigint not null,
  status text not null default 'pending_payment'
    check (status in ('pending_payment', 'confirmed', 'expired', 'payment_failed', 'refund_due')),
  hold_expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create unique index bookings_one_live_per_passenger on public.bookings (trip_instance_id, passenger_id)
  where status in ('pending_payment', 'confirmed');
create index bookings_instance_idx on public.bookings (trip_instance_id);
create index bookings_passenger_idx on public.bookings (passenger_id);
create index bookings_payment_idx on public.bookings (payment_id);
create index payments_passenger_idx on public.payments (passenger_id);

alter table public.payments enable row level security;
alter table public.bookings enable row level security;
revoke insert, update, delete, truncate on public.payments, public.bookings from anon, authenticated;
create policy payments_select on public.payments
  for select to authenticated using (passenger_id = (select auth.uid()));
create policy bookings_select on public.bookings
  for select to authenticated
  using (
    passenger_id = (select auth.uid())
    or exists (
      select 1 from public.trip_instances i join public.trips t on t.id = i.trip_id
      where i.id = trip_instance_id and t.driver_id = (select auth.uid())
    )
  );

-- Atomically hold one seat on each listed instance and create the payment. Raises FULL / ALREADY_BOOKED / DEPARTED.
-- p_items: [{instance_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo}]
create function public.create_booking_hold(
  p_reference text, p_passenger uuid, p_provider text, p_now timestamptz, p_hold_minutes int, p_items jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_payment uuid;
  v_total bigint;
  v_item record;
  v_inst record;
  v_live int;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID';
  end if;
  if p_hold_minutes is null or p_hold_minutes <= 0 then
    raise exception 'INVALID';
  end if;

  -- Lock all instances in a fixed order so concurrent multi-day holds cannot deadlock.
  perform 1 from public.trip_instances
    where id in (select (x ->> 'instance_id')::uuid from jsonb_array_elements(p_items) x)
    order by id for update;

  for v_item in
    select (x ->> 'instance_id')::uuid as instance_id,
           (x ->> 'pickup_position')::int as pickup_position,
           (x ->> 'dropoff_position')::int as dropoff_position,
           (x ->> 'segment_m')::int as segment_m,
           (x ->> 'seat_price_kobo')::bigint as seat_price_kobo,
           (x ->> 'booking_fee_kobo')::bigint as booking_fee_kobo
    from jsonb_array_elements(p_items) x order by 1
  loop
    select id, status, departure_at, seats_offered into v_inst from public.trip_instances where id = v_item.instance_id;
    if not found or v_inst.status <> 'scheduled' then raise exception 'UNAVAILABLE'; end if;
    if v_inst.departure_at <= p_now then raise exception 'DEPARTED'; end if;
    if exists (
      select 1 from public.bookings b
      where b.trip_instance_id = v_item.instance_id and b.passenger_id = p_passenger
        and (b.status = 'confirmed' or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
    ) then raise exception 'ALREADY_BOOKED'; end if;
    select count(*)::int into v_live from public.bookings b
      where b.trip_instance_id = v_item.instance_id
        and (b.status = 'confirmed' or (b.status = 'pending_payment' and b.hold_expires_at > p_now));
    if v_live >= v_inst.seats_offered then raise exception 'FULL'; end if;
  end loop;

  select sum((x ->> 'seat_price_kobo')::bigint + (x ->> 'booking_fee_kobo')::bigint) into v_total
    from jsonb_array_elements(p_items) x;
  insert into public.payments (reference, passenger_id, amount_kobo, provider)
    values (p_reference, p_passenger, v_total, p_provider) returning id into v_payment;

  -- An expired pending hold from the same passenger no longer counts as live; mark it so the unique index lets the new hold in.
  update public.bookings set status = 'expired'
    where passenger_id = p_passenger and status = 'pending_payment' and hold_expires_at <= p_now
      and trip_instance_id in (select (x ->> 'instance_id')::uuid from jsonb_array_elements(p_items) x);

  insert into public.bookings (payment_id, trip_instance_id, passenger_id, pickup_position, dropoff_position,
                               segment_m, seat_price_kobo, booking_fee_kobo, hold_expires_at)
    select v_payment, (x ->> 'instance_id')::uuid, p_passenger, (x ->> 'pickup_position')::int,
           (x ->> 'dropoff_position')::int, (x ->> 'segment_m')::int, (x ->> 'seat_price_kobo')::bigint,
           (x ->> 'booking_fee_kobo')::bigint, p_now + make_interval(mins => p_hold_minutes)
    from jsonb_array_elements(p_items) x;
  return v_payment;
end;
$$;
revoke all on function public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb) from public, anon, authenticated;
grant execute on function public.create_booking_hold(text, uuid, text, timestamptz, int, jsonb) to service_role;

-- Seat counts now come from live bookings (confirmed, or pending with an unexpired hold); departed rides are not listed.
create or replace function public.search_trips(
  p_from_lat float8, p_from_lng float8, p_to_lat float8, p_to_lng float8,
  p_window_start timestamptz, p_window_end timestamptz, p_radius_m int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_women_drivers_only boolean, p_now timestamptz
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean
)
language sql stable security definer set search_path = '' as $$
  with origin as (select extensions.st_setsrid(extensions.st_makepoint(p_from_lng, p_from_lat), 4326)::extensions.geography as g),
       dest as (select extensions.st_setsrid(extensions.st_makepoint(p_to_lng, p_to_lat), 4326)::extensions.geography as g)
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered - live.n,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  cross join lateral (
    select count(*)::int as n from public.bookings b
    where b.trip_instance_id = i.id
      and (b.status = 'confirmed' or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
  ) live
  cross join origin o
  cross join dest d
  cross join lateral (
    select s.* from public.trip_stops s
    where s.trip_id = t.id and extensions.st_dwithin(s.location, o.g, p_radius_m)
    order by extensions.st_distance(s.location, o.g), s.position limit 1
  ) pu
  cross join lateral (
    select s.* from public.trip_stops s
    where s.trip_id = t.id and s.position > pu.position and extensions.st_dwithin(s.location, d.g, p_radius_m)
    order by extensions.st_distance(s.location, d.g), s.position limit 1
  ) dr
  where i.status = 'scheduled'
    and t.status = 'active'
    and dp.status = 'active'
    and i.departure_at + make_interval(mins => pu.minutes_from_start) between p_window_start and p_window_end
    and i.seats_offered - live.n > 0
    and i.departure_at > p_now
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false))
    and (not coalesce(p_women_drivers_only, false) or dp.gender = 'female')
  order by 7, 1;
$$;
revoke all on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  from public, anon, authenticated;
grant execute on function public.search_trips(float8, float8, float8, float8, timestamptz, timestamptz, int, uuid, boolean, boolean, timestamptz)
  to service_role;


-- One instance with explicit stop positions, under the same visibility rules as search_trips.
-- instance_detail still returns a full ride (seats_left 0) so the page and quote can say so; booking is blocked by create_booking_hold.
create or replace function public.instance_detail(
  p_instance uuid, p_pickup_position int, p_dropoff_position int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_now timestamptz
) returns table (
  instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz,
  dropoff_position int, dropoff_name text, segment_m int, seats_left int,
  rate_per_km_kobo int, women_only boolean, no_smoking boolean, has_ac boolean, quiet_ride boolean
)
language sql stable security definer set search_path = '' as $$
  select i.id, t.id, t.driver_id, i.departure_at,
         pu.position, pu.name, i.departure_at + make_interval(mins => pu.minutes_from_start),
         dr.position, dr.name, (dr.km_from_start_m - pu.km_from_start_m),
         i.seats_offered - live.n,
         t.rate_per_km_kobo, t.women_only, t.no_smoking, t.has_ac, t.quiet_ride
  from public.trip_instances i
  join public.trips t on t.id = i.trip_id
  join public.profiles dp on dp.id = t.driver_id
  cross join lateral (
    select count(*)::int as n from public.bookings b
    where b.trip_instance_id = i.id
      and (b.status = 'confirmed' or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
  ) live
  join public.trip_stops pu on pu.trip_id = t.id and pu.position = p_pickup_position
  join public.trip_stops dr on dr.trip_id = t.id and dr.position = p_dropoff_position
  where i.id = p_instance
    and dr.position > pu.position
    and i.status = 'scheduled'
    and t.status = 'active'
    and dp.status = 'active'
    and i.seats_offered > 0
    and i.departure_at > p_now
    and t.driver_id is distinct from p_viewer
    and (not t.women_only or coalesce(p_viewer_is_verified_female, false));
$$;
revoke all on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.instance_detail(uuid, int, int, uuid, boolean, timestamptz) to service_role;


-- Fake payment provider state (dev/test only) and the double-entry ledger. No client access to either.
create table public.fake_payment_charges (
  reference text primary key,
  amount_kobo bigint not null,
  status text not null check (status in ('success', 'failed')),
  created_at timestamptz not null default now()
);
create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  txn_id uuid not null,
  account text not null check (account in ('paystack_cash', 'driver_payable', 'platform_fees', 'refund_payable')),
  driver_id uuid references public.profiles on delete set null,
  booking_id uuid references public.bookings on delete set null,
  payment_id uuid not null references public.payments on delete cascade,
  debit_kobo bigint not null default 0,
  credit_kobo bigint not null default 0,
  check (debit_kobo >= 0 and credit_kobo >= 0 and (debit_kobo = 0) <> (credit_kobo = 0)),
  created_at timestamptz not null default now()
);
create index ledger_entries_payment_idx on public.ledger_entries (payment_id);
create index ledger_entries_txn_idx on public.ledger_entries (txn_id);
alter table public.fake_payment_charges enable row level security;
alter table public.ledger_entries enable row level security;
revoke all on public.fake_payment_charges, public.ledger_entries from anon, authenticated;

-- Confirm a paid payment exactly once and post one balanced ledger transaction.
-- Candidates are this payment's bookings still pending_payment, or 'expired' (a later re-hold by the same passenger may have flipped a lapsed hold).
-- Returns 'already_processed' | 'failed' | 'confirmed' | 'partially_refund_due' | 'refund_due'.
create function public.confirm_payment(p_reference text, p_paid_amount_kobo bigint, p_now timestamptz)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments;
  v_b record;
  v_inst record;
  v_txn uuid := gen_random_uuid();
  v_ok boolean;
  v_n_confirmed int := 0;
  v_n_refund int := 0;
  v_debits bigint;
  v_credits bigint;
begin
  select * into v_pay from public.payments where reference = p_reference for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  -- Captured money must always be in the ledger: a payment that failed earlier but is now reported paid
  -- (e.g. the charge start timed out) is recorded once as refundable; failure_reason marks it as posted.
  if v_pay.status = 'failed' and v_pay.failure_reason is distinct from 'amount_mismatch'
     and v_pay.failure_reason is distinct from 'paid_after_failure' and p_paid_amount_kobo > 0 then
    update public.payments set failure_reason = 'paid_after_failure', paid_at = p_now where id = v_pay.id;
    insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo) values (v_txn, 'paystack_cash', v_pay.id, p_paid_amount_kobo);
    insert into public.ledger_entries (txn_id, account, payment_id, credit_kobo) values (v_txn, 'refund_payable', v_pay.id, p_paid_amount_kobo);
    select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits from public.ledger_entries where txn_id = v_txn;
    if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    return 'refund_due';
  end if;
  if v_pay.status <> 'initialized' then return 'already_processed'; end if;

  if p_paid_amount_kobo is distinct from v_pay.amount_kobo then
    update public.payments set status = 'failed', failure_reason = 'amount_mismatch', paid_at = p_now where id = v_pay.id;
    update public.bookings set status = 'payment_failed'
      where payment_id = v_pay.id and status in ('pending_payment', 'expired');
    if p_paid_amount_kobo > 0 then
      insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo) values (v_txn, 'paystack_cash', v_pay.id, p_paid_amount_kobo);
      insert into public.ledger_entries (txn_id, account, payment_id, credit_kobo) values (v_txn, 'refund_payable', v_pay.id, p_paid_amount_kobo);
      select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits from public.ledger_entries where txn_id = v_txn;
      if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    end if;
    return 'failed';
  end if;

  update public.payments set status = 'success', paid_at = p_now where id = v_pay.id;

  -- Lock the instances in a fixed order, as create_booking_hold does.
  perform 1 from public.trip_instances
    where id in (select trip_instance_id from public.bookings where payment_id = v_pay.id and status in ('pending_payment', 'expired'))
    order by id for update;

  insert into public.ledger_entries (txn_id, account, payment_id, debit_kobo)
    values (v_txn, 'paystack_cash', v_pay.id, v_pay.amount_kobo);

  for v_b in
    select * from public.bookings where payment_id = v_pay.id and status in ('pending_payment', 'expired')
    order by trip_instance_id
  loop
    select i.id, i.status, i.departure_at, i.seats_offered, t.driver_id into v_inst
      from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;

    if v_b.status = 'pending_payment' and v_b.hold_expires_at > p_now then
      v_ok := true;
    else
      v_ok := v_inst.status = 'scheduled' and v_inst.departure_at > p_now
        and not exists (
          select 1 from public.bookings o
          where o.trip_instance_id = v_b.trip_instance_id and o.passenger_id = v_b.passenger_id and o.id <> v_b.id
            and (o.status = 'confirmed' or (o.status = 'pending_payment' and o.hold_expires_at > p_now))
        )
        and (
          select count(*) from public.bookings o
          where o.trip_instance_id = v_b.trip_instance_id and o.id <> v_b.id
            and (o.status = 'confirmed' or (o.status = 'pending_payment' and o.hold_expires_at > p_now))
        ) < v_inst.seats_offered;
    end if;

    if v_ok then
      -- A lapsed pending hold of the same passenger on this instance would trip the live-booking unique index.
      update public.bookings set status = 'expired'
        where trip_instance_id = v_b.trip_instance_id and passenger_id = v_b.passenger_id
          and id <> v_b.id and status = 'pending_payment' and hold_expires_at <= p_now;
      update public.bookings set status = 'confirmed' where id = v_b.id;
      insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, credit_kobo)
        values (v_txn, 'driver_payable', v_inst.driver_id, v_b.id, v_pay.id, v_b.seat_price_kobo);
      if v_b.booking_fee_kobo > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
          values (v_txn, 'platform_fees', v_b.id, v_pay.id, v_b.booking_fee_kobo);
      end if;
      v_n_confirmed := v_n_confirmed + 1;
    else
      update public.bookings set status = 'refund_due' where id = v_b.id;
      insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
        values (v_txn, 'refund_payable', v_b.id, v_pay.id, v_b.seat_price_kobo + v_b.booking_fee_kobo);
      v_n_refund := v_n_refund + 1;
    end if;
  end loop;

  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits or v_debits <> v_pay.amount_kobo then
    raise exception 'LEDGER_UNBALANCED';
  end if;

  if v_n_refund = 0 then return 'confirmed'; end if;
  if v_n_confirmed = 0 then return 'refund_due'; end if;
  return 'partially_refund_due';
end;
$$;
revoke all on function public.confirm_payment(text, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.confirm_payment(text, bigint, timestamptz) to service_role;

-- Release the hold of a payment that failed (initialized -> failed). A no-op for any other state.
create function public.mark_payment_failed(p_reference text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_pay public.payments;
begin
  select * into v_pay from public.payments where reference = p_reference for update;
  if not found or v_pay.status <> 'initialized' then return; end if;
  update public.payments set status = 'failed', failure_reason = 'provider_failed' where id = v_pay.id;
  update public.bookings set status = 'payment_failed'
    where payment_id = v_pay.id and status in ('pending_payment', 'expired');
end;
$$;
revoke all on function public.mark_payment_failed(text) from public, anon, authenticated;
grant execute on function public.mark_payment_failed(text) to service_role;
