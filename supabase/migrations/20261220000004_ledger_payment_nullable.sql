-- Phase 3 task 3 fix: money not tied to a passenger payment (the driver late fee, later payouts) carries no payment_id.
alter table public.ledger_entries alter column payment_id drop not null;
alter table public.ledger_entries add constraint ledger_entries_payment_required check (
  payment_id is not null or account not in ('paystack_cash', 'driver_payable', 'refund_payable'));

create or replace function public._cancel_instance(p_instance uuid, p_now timestamptz, p_penalties boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst record;
  v_pol public.policy_settings;
  v_b record;
  v_dp bigint;
  v_fee bigint;
  v_got bigint;
  v_total bigint := 0;
  v_refunds jsonb := '[]'::jsonb;
  v_live int := 0;
  v_hours numeric;
  v_tier text := 'free';
  v_strike boolean := false;
  v_paused boolean := false;
  v_strikes int;
  v_txn uuid;
  v_debits bigint;
  v_credits bigint;
begin
  select i.id, i.status, i.departure_at, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = p_instance for update of i;
  if not found or v_inst.status <> 'scheduled' then return null; end if;
  select * into v_pol from public.policy_settings where id = 1;

  for v_b in
    select b.id, b.passenger_id, b.status, b.payment_id from public.bookings b
    where b.trip_instance_id = p_instance
      and b.status in ('requested', 'confirmed', 'boarded', 'cancelled_by_passenger')
    order by b.id for update
  loop
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp from public.ledger_entries
      where booking_id = v_b.id and account = 'driver_payable';
    select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
      where booking_id = v_b.id and account = 'platform_fees';
    if v_b.status = 'cancelled_by_passenger' then
      -- Only a passenger who was refunded less than they paid (half or nothing) gets the rest.
      if v_dp <= 0 then continue; end if;
    else
      v_live := v_live + 1;
      update public.bookings set status = 'cancelled_by_driver', cancelled_at = p_now where id = v_b.id;
    end if;
    v_got := public._refund_booking(v_b.id, v_inst.driver_id, v_dp, v_fee);
    v_total := v_total + v_got;
    v_refunds := v_refunds || jsonb_build_object('booking_id', v_b.id, 'passenger_id', v_b.passenger_id, 'refund_kobo', v_got);
  end loop;

  -- A hold paid after the cancel must be refunded by confirm_payment, not confirmed.
  update public.bookings set status = 'expired'
    where trip_instance_id = p_instance and status = 'pending_payment';

  update public.trip_instances set status = 'cancelled', cancelled_at = p_now, cancel_reason = p_reason where id = p_instance;

  if p_penalties and v_live > 0 then
    v_hours := extract(epoch from (v_inst.departure_at - p_now)) / 3600.0;
    if v_hours >= v_pol.driver_strike_hours then v_tier := 'free';
    elsif v_hours >= v_pol.driver_fee_hours then v_tier := 'strike';
    else v_tier := 'strike_and_fee';
    end if;
    if v_tier <> 'free' then
      insert into public.driver_strikes (driver_id, instance_id, tier, created_at)
        values (v_inst.driver_id, p_instance, v_tier, p_now);
      v_strike := true;
      if v_tier = 'strike_and_fee' and v_pol.driver_late_cancel_fee_kobo > 0 then
        v_txn := gen_random_uuid();
        insert into public.ledger_entries (txn_id, account, driver_id, debit_kobo)
          values (v_txn, 'driver_available', v_inst.driver_id, v_pol.driver_late_cancel_fee_kobo);
        insert into public.ledger_entries (txn_id, account, driver_id, credit_kobo)
          values (v_txn, 'platform_fees', v_inst.driver_id, v_pol.driver_late_cancel_fee_kobo);
        select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
          from public.ledger_entries where txn_id = v_txn;
        if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
      end if;
      select count(*)::int into v_strikes from public.driver_strikes
        where driver_id = v_inst.driver_id and created_at > p_now - make_interval(days => v_pol.strike_window_days);
      if v_strikes >= v_pol.strikes_to_pause then
        update public.profiles set status = 'paused' where id = v_inst.driver_id and status = 'active';
        v_paused := found;
      end if;
    end if;
  end if;

  return jsonb_build_object('refunded_kobo', v_total, 'tier', v_tier, 'strike', v_strike, 'paused', v_paused,
                            'driver_id', v_inst.driver_id, 'departure_at', v_inst.departure_at, 'refunds', v_refunds);
end;
$$;


revoke all on function public._cancel_instance(uuid, timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function public._cancel_instance(uuid, timestamptz, boolean, text) to service_role;
