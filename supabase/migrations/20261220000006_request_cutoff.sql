-- Phase 3 task 4 fix: approve-mode seats cannot be requested within 15 minutes of departure.

create or replace function public.create_booking_hold(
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
    select i.id, i.status, i.departure_at, i.seats_offered, t.booking_mode into v_inst
      from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_item.instance_id;
    if not found or v_inst.status <> 'scheduled' then raise exception 'UNAVAILABLE'; end if;
    if v_inst.departure_at <= p_now then raise exception 'DEPARTED'; end if;
    if v_inst.booking_mode = 'approve' and v_inst.departure_at - interval '15 minutes' <= p_now then raise exception 'TOO_CLOSE'; end if;
    if exists (
      select 1 from public.bookings b
      where b.trip_instance_id = v_item.instance_id and b.passenger_id = p_passenger
        and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
    ) then raise exception 'ALREADY_BOOKED'; end if;
    select count(*)::int into v_live from public.bookings b
      where b.trip_instance_id = v_item.instance_id
        and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now));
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
    -- An approve-mode request needs time for the driver to answer: expiry would already have passed otherwise.
    if v_inst.status <> 'scheduled' or v_inst.departure_at <= p_now
       or (v_inst.booking_mode = 'approve' and v_inst.departure_at - interval '15 minutes' <= p_now) then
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



-- A boarding code is unique within its instance; a direct write that collides fails loudly.
create unique index bookings_boarding_code_unique on public.bookings (trip_instance_id, boarding_code)
  where boarding_code is not null;
