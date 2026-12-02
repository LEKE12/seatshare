-- Phase 3 final review fixes.
--  FI1  lapsed instances: a scheduled instance with no live booking past departure + driver_no_show_after_minutes is
--       cancelled (reason 'lapsed', no refunds, no penalties) so the release job pays any late-cancel share it keeps.
--  FI2  pausing a driver (3rd strike or admin) cancels their scheduled instances with live bookings, penalties off,
--       reason 'driver_paused', full refunds. A non-active driver is never given a strike or fee. stop_user_trips covers
--       every scheduled instance, including ones past departure.
--  M-A  a passenger can't cancel once the instance's departure_at has passed.
--  Minors: driver cancel refunds a passenger-cancelled booking's remaining fee (1), no_show can be disputed (2),
--       requests can be answered on an in_progress instance (3), anonymise_user deletes notifications (6),
--       the last driver position is deleted when an instance ends or is cancelled (7), release_booking re-checks the
--       instance inside the lock (Task 8 M1).
-- Lock order: driver profile (no key update) -> instance -> bookings by id.

alter table public.trip_instances add constraint trip_instances_cancel_reason_check check (
  cancel_reason is null
  or cancel_reason in ('driver', 'driver_removed', 'driver_no_show', 'driver_paused', 'lapsed'));

-- Cancels one scheduled instance and refunds every passenger in full (their remaining driver share + fee).
-- p_penalties false (driver removed, paused or anonymised): no strike, no late fee. Penalties also never apply to a
-- driver whose profile is not 'active'. When the strike pauses the driver, their other scheduled instances with live
-- bookings are cancelled without penalties ('paused_cancels' in the result). Returns null when not scheduled.
create or replace function public._cancel_instance(p_instance uuid, p_now timestamptz, p_penalties boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_driver uuid;
  v_driver_status public.account_status;
  v_penalties boolean;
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
  v_paused_cancels jsonb := '[]'::jsonb;
  v_strikes int;
  v_txn uuid;
  v_debits bigint;
  v_credits bigint;
begin
  select t.driver_id into v_driver from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = p_instance;
  if not found then return null; end if;
  -- The driver profile first: the strike may pause it, and set_user_status locks it before the instances.
  select status into v_driver_status from public.profiles where id = v_driver for no key update;
  v_penalties := p_penalties and v_driver_status = 'active';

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
      -- The driver is not running the ride: whatever the passenger did not get back (seat share and/or fee) comes back.
      if v_dp <= 0 and v_fee <= 0 then continue; end if;
      v_dp := greatest(v_dp, 0);
      v_fee := greatest(v_fee, 0);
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
  delete from public.instance_locations where instance_id = p_instance;

  if v_penalties and v_live > 0 then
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
        if v_paused then
          -- Penalties off below, so this never recurses into another pause. This instance is already cancelled.
          v_paused_cancels := public._cancel_paused_driver_instances(v_inst.driver_id, p_now);
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object('refunded_kobo', v_total, 'tier', v_tier, 'strike', v_strike, 'paused', v_paused,
                            'driver_id', v_inst.driver_id, 'departure_at', v_inst.departure_at, 'refunds', v_refunds,
                            'paused_cancels', v_paused_cancels);
end;
$$;
revoke all on function public._cancel_instance(uuid, timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function public._cancel_instance(uuid, timestamptz, boolean, text) to service_role;

-- A paused driver can't start their trips: cancels every scheduled instance of theirs with a live booking
-- (requested/confirmed/boarded, or an unexpired hold), past departure included, with full refunds and no penalties.
-- Returns the _cancel_instance results (the caller notifies the passengers).
create function public._cancel_paused_driver_instances(p_driver uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_i record;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  for v_i in
    select i.id from public.trip_instances i join public.trips t on t.id = i.trip_id
    where t.driver_id = p_driver and i.status = 'scheduled'
      and exists (
        select 1 from public.bookings b where b.trip_instance_id = i.id
          and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now)))
    order by i.id
  loop
    v_r := public._cancel_instance(v_i.id, p_now, false, 'driver_paused');
    if v_r is not null then v_out := v_out || jsonb_build_array(v_r); end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function public._cancel_paused_driver_instances(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public._cancel_paused_driver_instances(uuid, timestamptz) to service_role;

-- Job: (1) scheduled instances with live bookings that never started within driver_no_show_after_minutes of departure
-- are cancelled through _cancel_instance (penalties for an active driver: strike and fee; full refunds). Returns each
-- cancel result. (2) Scheduled instances past that point with no live booking lapse: cancelled with reason 'lapsed',
-- no refunds and no penalties, stale holds expired, so due_releases pays the shares kept from late passenger cancels.
create or replace function public.cancel_no_show_instances(p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pol public.policy_settings;
  v_i record;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  select * into v_pol from public.policy_settings where id = 1;
  for v_i in
    select i.id from public.trip_instances i
    where i.status = 'scheduled'
      and i.departure_at + make_interval(mins => v_pol.driver_no_show_after_minutes) <= p_now
      and exists (select 1 from public.bookings b where b.trip_instance_id = i.id and b.status in ('requested', 'confirmed'))
    order by i.id
  loop
    v_r := public._cancel_instance(v_i.id, p_now, true, 'driver_no_show');
    if v_r is not null then v_out := v_out || jsonb_build_array(v_r); end if;
  end loop;

  for v_i in
    select i.id from public.trip_instances i
    where i.status = 'scheduled'
      and i.departure_at + make_interval(mins => v_pol.driver_no_show_after_minutes) <= p_now
    order by i.id
  loop
    -- Re-check under the instance lock (bookings are created under it too).
    perform 1 from public.trip_instances where id = v_i.id and status = 'scheduled' for update;
    if not found then continue; end if;
    if exists (
      select 1 from public.bookings b where b.trip_instance_id = v_i.id
        and (b.status in ('requested', 'confirmed', 'boarded') or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
    ) then continue; end if;
    -- A hold paid later is refunded by confirm_payment (the instance is no longer scheduled).
    update public.bookings set status = 'expired' where trip_instance_id = v_i.id and status = 'pending_payment';
    update public.trip_instances set status = 'cancelled', cancelled_at = p_now, cancel_reason = 'lapsed' where id = v_i.id;
    delete from public.instance_locations where instance_id = v_i.id;
  end loop;
  return v_out;
end;
$$;
revoke all on function public.cancel_no_show_instances(timestamptz) from public, anon, authenticated;
grant execute on function public.cancel_no_show_instances(timestamptz) to service_role;

-- Stops a user's trips and cancels every scheduled departure (past departure included: they can no longer start it)
-- through the driver-cancel logic: full refunds, no strike, no late fee. Returns the number of departures cancelled.
create or replace function public.stop_user_trips(p_user uuid, p_now timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_i record;
  v_cancelled int := 0;
begin
  update public.trips set status = 'stopped' where driver_id = p_user and status <> 'stopped';
  for v_i in
    select i.id from public.trip_instances i join public.trips t on t.id = i.trip_id
    where t.driver_id = p_user and i.status = 'scheduled'
    order by i.id
  loop
    if public._cancel_instance(v_i.id, p_now, false, 'driver_removed') is not null then
      v_cancelled := v_cancelled + 1;
    end if;
  end loop;
  return v_cancelled;
end;
$$;
revoke all on function public.stop_user_trips(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.stop_user_trips(uuid, timestamptz) to service_role;

-- One transaction: verify the active admin, refuse self and admin targets, lock the profile, change status
-- (pause cancels the user's scheduled instances with live bookings, full refunds; remove also clears is_admin and stops
-- the user's trips with refunds), audit. warn changes nothing but is audited.
-- Returns {action, trips_stopped, cancelled: [_cancel_instance results]}; the caller sends notifications afterwards.
-- Errors: NOT_ADMIN, BAD_ACTION, SELF, TARGET_ADMIN, NOT_FOUND.
create or replace function public.set_user_status(p_admin uuid, p_user uuid, p_action text, p_note text, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_target record;
  v_stopped int := 0;
  v_cancelled jsonb := '[]'::jsonb;
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if p_action is null or p_action not in ('warn', 'pause', 'remove', 'reactivate') then raise exception 'BAD_ACTION'; end if;
  if p_admin = p_user then raise exception 'SELF'; end if;
  select id, is_admin into v_target from public.profiles where id = p_user for no key update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_target.is_admin then raise exception 'TARGET_ADMIN'; end if;
  if p_action = 'pause' then
    update public.profiles set status = 'paused' where id = p_user;
    v_cancelled := public._cancel_paused_driver_instances(p_user, p_now);
    v_stopped := jsonb_array_length(v_cancelled);
  elsif p_action = 'reactivate' then
    update public.profiles set status = 'active' where id = p_user;
  elsif p_action = 'remove' then
    update public.profiles set status = 'removed', is_admin = false where id = p_user;
    v_stopped := public.stop_user_trips(p_user, p_now);
  end if;
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'user_' || p_action, p_user, jsonb_build_object('note', left(coalesce(p_note, ''), 500), 'trips_stopped', v_stopped), p_now);
  return jsonb_build_object('action', p_action, 'trips_stopped', v_stopped, 'cancelled', v_cancelled);
end;
$$;
revoke all on function public.set_user_status(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.set_user_status(uuid, uuid, text, text, timestamptz) to service_role;

-- Passenger cancels one booking. Returns {refund_kobo, tier, driver_id, departure_at}.
-- Errors: NOT_CANCELLABLE (not theirs, wrong status, instance not scheduled, departure passed, or already cancelled).
create or replace function public.cancel_booking_passenger(p_booking uuid, p_passenger uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst_id uuid;
  v_inst record;
  v_b record;
  v_pol public.policy_settings;
  v_hours numeric;
  v_tier text;
  v_dp_bal bigint;
  v_fee_bal bigint;
  v_dp bigint;
  v_fee bigint := 0;
begin
  select trip_instance_id into v_inst_id from public.bookings where id = p_booking and passenger_id = p_passenger;
  if not found then raise exception 'NOT_CANCELLABLE'; end if;
  -- Instance first, then the booking: the same order the driver cancel uses.
  select i.id, i.status, i.departure_at, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_inst_id for update of i;
  select * into v_b from public.bookings where id = p_booking for update;
  if v_b.passenger_id <> p_passenger or v_b.status not in ('requested', 'confirmed') or v_inst.status <> 'scheduled' then
    raise exception 'NOT_CANCELLABLE';
  end if;
  -- After departure the driver no-show job and the dispute flow own the booking.
  if v_inst.departure_at <= p_now then raise exception 'NOT_CANCELLABLE'; end if;
  select * into v_pol from public.policy_settings where id = 1;
  v_hours := extract(epoch from (v_inst.departure_at - p_now)) / 3600.0;
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp_bal from public.ledger_entries
    where booking_id = p_booking and account = 'driver_payable';
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee_bal from public.ledger_entries
    where booking_id = p_booking and account = 'platform_fees';

  if v_b.status = 'requested' then
    -- Not yet accepted by the driver: everything comes back.
    v_tier := 'full';
    v_dp := v_dp_bal;
    v_fee := v_fee_bal;
  else
    if v_hours >= v_pol.passenger_full_refund_hours then v_tier := 'full'; v_dp := v_b.seat_price_kobo;
    elsif v_hours >= v_pol.passenger_half_refund_hours then
      v_tier := 'half'; v_dp := (v_b.seat_price_kobo * v_pol.passenger_half_refund_pct) / 100; -- integer division floors
    else v_tier := 'none'; v_dp := 0;
    end if;
    v_dp := least(v_dp, v_dp_bal);
  end if;

  perform public._refund_booking(p_booking, v_inst.driver_id, v_dp, v_fee);
  update public.bookings set status = 'cancelled_by_passenger', cancelled_at = p_now where id = p_booking;
  return jsonb_build_object('refund_kobo', v_dp + v_fee, 'tier', v_tier, 'driver_id', v_inst.driver_id,
                            'departure_at', v_inst.departure_at);
end;
$$;
revoke all on function public.cancel_booking_passenger(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.cancel_booking_passenger(uuid, uuid, timestamptz) to service_role;

-- Anonymising a user also removes the phone numbers they saved for their emergency contacts and their notifications
-- (which name other users and carry boarding codes).
create or replace function public.anonymise_user(p_user uuid, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set
    first_name = 'Removed', last_name = 'User', photo_path = null, status = 'removed', is_admin = false,
    nin_hash = null, nin_last4 = null, date_of_birth = null,
    phone = 'removed-' || p_user::text -- frees the phone for a new account
  where id = p_user;
  if not found then
    raise exception 'no such user %', p_user;
  end if;
  update public.driver_applications set plate = 'REMOVED-' || left(p_user::text, 8), licence_number = null
    where user_id = p_user;
  delete from public.driver_documents
    where application_id in (select id from public.driver_applications where user_id = p_user);
  delete from public.verification_attempts where user_id = p_user;
  delete from public.emergency_contacts where user_id = p_user;
  delete from public.notifications where user_id = p_user;
  perform public.stop_user_trips(p_user, p_now);
end;
$$;

-- Ends an in_progress instance: boarded -> completed, confirmed -> not_boarded, requested -> expired with a full refund,
-- unpaid holds -> expired. The last driver position is deleted. The caller has checked authority.
-- Returns null when the instance is not in_progress.
create or replace function public._end_instance(p_instance uuid, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inst record;
  v_b record;
  v_dp bigint;
  v_fee bigint;
  v_completed jsonb := '[]'::jsonb;
  v_not_boarded jsonb := '[]'::jsonb;
  v_refunded int := 0;
begin
  select i.id, i.status, i.trip_id, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = p_instance for update of i;
  if not found or v_inst.status <> 'in_progress' then return null; end if;
  for v_b in
    select b.id, b.passenger_id, b.status from public.bookings b
    where b.trip_instance_id = p_instance and b.status in ('boarded', 'confirmed', 'requested', 'pending_payment')
    order by b.id for update
  loop
    if v_b.status = 'boarded' then
      update public.bookings set status = 'completed', dropped_at = coalesce(dropped_at, p_now) where id = v_b.id;
    elsif v_b.status = 'confirmed' then
      update public.bookings set status = 'not_boarded' where id = v_b.id;
      v_not_boarded := v_not_boarded || jsonb_build_object('booking_id', v_b.id, 'passenger_id', v_b.passenger_id);
    elsif v_b.status = 'requested' then
      update public.bookings set status = 'expired', cancelled_at = p_now where id = v_b.id;
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_dp from public.ledger_entries
        where booking_id = v_b.id and account = 'driver_payable';
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
        where booking_id = v_b.id and account = 'platform_fees';
      perform public._refund_booking(v_b.id, v_inst.driver_id, v_dp, v_fee);
      v_refunded := v_refunded + 1;
    else
      -- A hold paid after the trip ended is refunded by confirm_payment (the instance is no longer scheduled).
      update public.bookings set status = 'expired' where id = v_b.id;
    end if;
  end loop;
  update public.trip_instances set status = 'completed', ended_at = p_now where id = p_instance;
  delete from public.instance_locations where instance_id = p_instance;
  -- Everyone who rode, including passengers dropped off earlier (they all get asked to rate).
  select coalesce(jsonb_agg(jsonb_build_object('booking_id', b.id, 'passenger_id', b.passenger_id) order by b.id), '[]'::jsonb)
    into v_completed from public.bookings b where b.trip_instance_id = p_instance and b.status = 'completed';
  return jsonb_build_object('instance_id', p_instance, 'trip_id', v_inst.trip_id, 'driver_id', v_inst.driver_id,
                            'completed', v_completed, 'not_boarded', v_not_boarded, 'requests_refunded', v_refunded);
end;
$$;
revoke all on function public._end_instance(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public._end_instance(uuid, timestamptz) to service_role;

-- The passenger disputes a finished ride: locks the booking, sets disputed_at (the release job then skips it) and files a report.
-- A passenger marked no_show can dispute too. Errors: NOT_YOURS (not the passenger's, or not completed / not_boarded /
-- no_show), WINDOW_CLOSED (past problem_window_minutes of the end, or already released), ALREADY_REPORTED.
create or replace function public.report_problem(p_passenger uuid, p_booking uuid, p_details text, p_now timestamptz)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_ended timestamptz;
  v_window int;
  v_id uuid;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.passenger_id <> p_passenger or v_b.status not in ('completed', 'not_boarded', 'no_show') then
    raise exception 'NOT_YOURS';
  end if;
  select t.driver_id, i.ended_at into v_driver, v_ended
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;
  select problem_window_minutes into v_window from public.policy_settings where id = 1;
  if v_ended is null or v_b.released_at is not null or p_now > v_ended + make_interval(mins => v_window) then
    raise exception 'WINDOW_CLOSED';
  end if;
  if v_b.disputed_at is not null or v_b.dispute_resolved_at is not null then raise exception 'ALREADY_REPORTED'; end if;
  update public.bookings set disputed_at = p_now where id = p_booking;
  insert into public.reports (reporter_id, reported_user_id, booking_id, reason, details, is_dispute, created_at)
    values (p_passenger, v_driver, p_booking, 'other', p_details, true, p_now)
    returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.report_problem(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.report_problem(uuid, uuid, text, timestamptz) to service_role;

-- Driver approves or declines every pending request of one payment. Requests stay answerable once the trip has started
-- early (inside the start window), until they expire.
create or replace function public.decide_request(p_payment uuid, p_driver uuid, p_approve boolean, p_now timestamptz) returns int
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
    where b.payment_id = p_payment and t.driver_id = p_driver and i.status in ('scheduled', 'in_progress')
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

-- Moves the booking's whole driver_payable balance to driver_available. Returns the amount; 0 when already released,
-- disputed, not in a releasable status, the instance is not finished or not yet past release_after_minutes, or nothing
-- is left. The booking row lock makes a second call a no-op.
create or replace function public.release_booking(p_booking uuid, p_now timestamptz) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_inst record;
  v_after int;
  v_driver uuid;
  v_bal bigint;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.released_at is not null or v_b.disputed_at is not null
     or v_b.status not in ('completed', 'no_show', 'cancelled_by_passenger') then
    return 0;
  end if;
  select i.status, coalesce(i.ended_at, i.cancelled_at) as finished_at, t.driver_id into v_inst
    from public.trip_instances i join public.trips t on t.id = i.trip_id where i.id = v_b.trip_instance_id;
  select release_after_minutes into v_after from public.policy_settings where id = 1;
  if v_inst.status not in ('completed', 'cancelled') or v_inst.finished_at is null
     or v_inst.finished_at + make_interval(mins => v_after) > p_now then
    return 0;
  end if;
  v_driver := v_inst.driver_id;
  select coalesce(sum(credit_kobo - debit_kobo), 0) into v_bal from public.ledger_entries
    where booking_id = p_booking and account = 'driver_payable';
  if v_bal <= 0 then return 0; end if;
  insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, debit_kobo)
    values (v_txn, 'driver_payable', v_driver, p_booking, v_b.payment_id, v_bal);
  insert into public.ledger_entries (txn_id, account, driver_id, booking_id, credit_kobo)
    values (v_txn, 'driver_available', v_driver, p_booking, v_bal);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  update public.bookings set released_at = p_now where id = p_booking;
  return v_bal;
end;
$$;
revoke all on function public.release_booking(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.release_booking(uuid, timestamptz) to service_role;
