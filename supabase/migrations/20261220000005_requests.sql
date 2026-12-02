-- Phase 3 task 4: "approve each request" trips with expiry and full refunds, boarding codes.

alter table public.trips
  add column booking_mode text not null default 'instant' check (booking_mode in ('instant', 'approve'));

-- post_trip stores the booking mode.
create or replace function public.post_trip(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t jsonb := payload -> 'trip';
  new_id uuid;
  s jsonb;
begin
  insert into public.trips (
    driver_id, kind, departure_time, one_off_date, days_of_week, start_date, end_date,
    seats_offered, rate_per_km_kobo, women_only, no_smoking, has_ac, quiet_ride, booking_mode
  ) values (
    (t ->> 'driver_id')::uuid, t ->> 'kind', (t ->> 'departure_time')::time, (t ->> 'one_off_date')::date,
    case when t -> 'days_of_week' is null or jsonb_typeof(t -> 'days_of_week') = 'null' then null
         else array(select jsonb_array_elements_text(t -> 'days_of_week')::int) end,
    (t ->> 'start_date')::date, (t ->> 'end_date')::date,
    (t ->> 'seats_offered')::int, (t ->> 'rate_per_km_kobo')::int,
    coalesce((t ->> 'women_only')::boolean, false), coalesce((t ->> 'no_smoking')::boolean, false),
    coalesce((t ->> 'has_ac')::boolean, false), coalesce((t ->> 'quiet_ride')::boolean, false),
    coalesce(t ->> 'booking_mode', 'instant')
  ) returning id into new_id;

  for s in select * from jsonb_array_elements(payload -> 'stops') loop
    insert into public.trip_stops (trip_id, position, place_id, name, location, km_from_start_m, minutes_from_start)
    values (
      new_id, (s ->> 'position')::int, s ->> 'place_id', s ->> 'name',
      extensions.st_setsrid(extensions.st_makepoint((s ->> 'lng')::float8, (s ->> 'lat')::float8), 4326)::extensions.geography,
      (s ->> 'km_from_start_m')::int, (s ->> 'minutes_from_start')::int
    );
  end loop;

  insert into public.trip_instances (trip_id, departure_at, seats_offered)
  select new_id, x::timestamptz, (t ->> 'seats_offered')::int
  from jsonb_array_elements_text(coalesce(payload -> 'instances', '[]'::jsonb)) x
  on conflict (trip_id, departure_at) do nothing;

  return new_id;
end;
$$;
revoke all on function public.post_trip(jsonb) from public, anon, authenticated;
grant execute on function public.post_trip(jsonb) to service_role;

-- Boarding codes: 4 crypto-random digits, unique among the instance's bookings.
-- p_forced lets tests force collisions; once exhausted (or null) random candidates are used.
-- The caller (or this function) holds the instance row lock so two bookings cannot pick the same code.
create function public._pick_boarding_code(p_instance uuid, p_forced text[] default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
  v_i int := 0;
  v_tries int := 0;
begin
  perform 1 from public.trip_instances where id = p_instance for update;
  loop
    v_tries := v_tries + 1;
    if v_tries > 1000 then raise exception 'NO_BOARDING_CODE'; end if;
    if p_forced is not null and v_i < coalesce(array_length(p_forced, 1), 0) then
      v_i := v_i + 1;
      v_code := p_forced[v_i];
    else
      v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint & 2147483647) % 10000)::text, 4, '0');
    end if;
    exit when not exists (
      select 1 from public.bookings b where b.trip_instance_id = p_instance and b.boarding_code = v_code
    );
  end loop;
  return v_code;
end;
$$;
revoke all on function public._pick_boarding_code(uuid, text[]) from public, anon, authenticated;
grant execute on function public._pick_boarding_code(uuid, text[]) to service_role;

-- Gives a booking a boarding code if it has none. Returns the code.
create function public._assign_boarding_code(p_booking uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_inst uuid;
  v_code text;
begin
  select trip_instance_id into v_inst from public.bookings where id = p_booking;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform 1 from public.trip_instances where id = v_inst for update;
  select boarding_code into v_code from public.bookings where id = p_booking for update;
  if v_code is not null then return v_code; end if;
  v_code := public._pick_boarding_code(v_inst);
  update public.bookings set boarding_code = v_code where id = p_booking;
  return v_code;
end;
$$;
revoke all on function public._assign_boarding_code(uuid) from public, anon, authenticated;
grant execute on function public._assign_boarding_code(uuid) to service_role;

-- confirm_payment: a seat is only granted on a scheduled, not-yet-departed instance (valid holds included);
-- approve-mode trips make 'requested' bookings with an expiry, instant trips confirm and get a boarding code.
create or replace function public.confirm_payment(p_reference text, p_paid_amount_kobo bigint, p_now timestamptz)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.payments;
  v_b record;
  v_inst record;
  v_txn uuid := gen_random_uuid();
  v_ok boolean;
  v_n_confirmed int := 0;
  v_pol public.policy_settings;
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

  select * into v_pol from public.policy_settings where id = 1;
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
    select i.id, i.status, i.departure_at, i.seats_offered, t.driver_id, t.booking_mode into v_inst
      from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;

    -- A seat is only ever granted on a scheduled instance that has not departed (a driver cancel or departure voids the hold).
    if v_inst.status <> 'scheduled' or v_inst.departure_at <= p_now then
      v_ok := false;
    elsif v_b.status = 'pending_payment' and v_b.hold_expires_at > p_now then
      v_ok := true;
    else
      v_ok := not exists (
          select 1 from public.bookings o
          where o.trip_instance_id = v_b.trip_instance_id and o.passenger_id = v_b.passenger_id and o.id <> v_b.id
            and (o.status in ('requested', 'confirmed', 'boarded') or (o.status = 'pending_payment' and o.hold_expires_at > p_now))
        )
        and (
          select count(*) from public.bookings o
          where o.trip_instance_id = v_b.trip_instance_id and o.id <> v_b.id
            and (o.status in ('requested', 'confirmed', 'boarded') or (o.status = 'pending_payment' and o.hold_expires_at > p_now))
        ) < v_inst.seats_offered;
    end if;

    if v_ok then
      -- A lapsed pending hold of the same passenger on this instance would trip the live-booking unique index.
      update public.bookings set status = 'expired'
        where trip_instance_id = v_b.trip_instance_id and passenger_id = v_b.passenger_id
          and id <> v_b.id and status = 'pending_payment' and hold_expires_at <= p_now;
      if v_inst.booking_mode = 'approve' then
        update public.bookings set status = 'requested',
          request_expires_at = least(p_now + make_interval(mins => v_pol.request_expiry_minutes),
                                     v_inst.departure_at - interval '15 minutes')
          where id = v_b.id;
      else
        update public.bookings set status = 'confirmed' where id = v_b.id;
        perform public._assign_boarding_code(v_b.id);
      end if;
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


-- Driver decision on every 'requested' booking of a payment. Returns the number of bookings changed.
-- Errors: NOT_YOURS (the payment has no booking on this driver's trips).
-- Lock order everywhere: instances (by id), then bookings.
create function public.decide_request(p_payment uuid, p_driver uuid, p_approve boolean, p_now timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_n int := 0;
  v_dp bigint;
  v_fee bigint;
begin
  if not exists (
    select 1 from public.bookings b
      join public.trip_instances i on i.id = b.trip_instance_id
      join public.trips t on t.id = i.trip_id
    where b.payment_id = p_payment and t.driver_id = p_driver
  ) then raise exception 'NOT_YOURS'; end if;

  perform 1 from public.trip_instances
    where id in (select trip_instance_id from public.bookings where payment_id = p_payment)
    order by id for update;

  for v_b in
    select b.id, b.payment_id from public.bookings b
      join public.trip_instances i on i.id = b.trip_instance_id
      join public.trips t on t.id = i.trip_id
    where b.payment_id = p_payment and t.driver_id = p_driver and i.status = 'scheduled'
    order by b.trip_instance_id
  loop
    -- Re-read under the booking lock: a concurrent decision or expiry may have settled it already.
    perform 1 from public.bookings
      where id = v_b.id and status = 'requested' and request_expires_at > p_now for update;
    if not found then continue; end if;
    if p_approve then
      update public.bookings set status = 'confirmed' where id = v_b.id;
      perform public._assign_boarding_code(v_b.id);
    else
      update public.bookings set status = 'declined', cancelled_at = p_now where id = v_b.id;
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp from public.ledger_entries
        where booking_id = v_b.id and account = 'driver_payable';
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
        where booking_id = v_b.id and account = 'platform_fees';
      perform public._refund_booking(v_b.id, p_driver, v_dp, v_fee);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.decide_request(uuid, uuid, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.decide_request(uuid, uuid, boolean, timestamptz) to service_role;

-- Expires every request whose time is up, refunding seat + fee in full. Returns the number expired.
create function public.expire_requests(p_now timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_n int := 0;
  v_driver uuid;
  v_dp bigint;
  v_fee bigint;
begin
  for v_b in
    select b.id, b.trip_instance_id from public.bookings b
    where b.status = 'requested' and b.request_expires_at <= p_now
    order by b.trip_instance_id, b.id
  loop
    select t.driver_id into v_driver from public.trip_instances i join public.trips t on t.id = i.trip_id
      where i.id = v_b.trip_instance_id for update of i;
    perform 1 from public.bookings
      where id = v_b.id and status = 'requested' and request_expires_at <= p_now for update;
    if not found then continue; end if;
    update public.bookings set status = 'expired', cancelled_at = p_now where id = v_b.id;
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp from public.ledger_entries
      where booking_id = v_b.id and account = 'driver_payable';
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
      where booking_id = v_b.id and account = 'platform_fees';
    perform public._refund_booking(v_b.id, v_driver, v_dp, v_fee);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.expire_requests(timestamptz) from public, anon, authenticated;
grant execute on function public.expire_requests(timestamptz) to service_role;
