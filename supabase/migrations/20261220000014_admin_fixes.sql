-- Phase 3 task 9 fix round 1: an admin must be is_admin AND status = 'active'; atomic admin moderation.

create function public._is_active_admin(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin and p.status = 'active' from public.profiles p where p.id = p_user), false);
$$;
revoke all on function public._is_active_admin(uuid) from public, anon, authenticated;
grant execute on function public._is_active_admin(uuid) to service_role;

-- RLS admin reads follow the same rule: a paused or removed admin reads nothing extra.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin and p.status = 'active' from public.profiles p where p.id = auth.uid()), false);
$$;

create or replace function public.resolve_dispute(p_booking uuid, p_admin uuid, p_outcome text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_seat bigint := 0;
  v_fee bigint := 0;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if p_outcome is null or p_outcome not in ('release', 'refund_seat', 'refund_all') then raise exception 'BAD_OUTCOME'; end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.disputed_at is null then raise exception 'NOT_DISPUTED'; end if;
  select t.driver_id into v_driver from public.trip_instances i join public.trips t on t.id = i.trip_id
    where i.id = v_b.trip_instance_id;

  if p_outcome <> 'release' then
    if v_b.released_at is null then
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_seat from public.ledger_entries
        where booking_id = p_booking and account = 'driver_payable';
    else
      -- What was released to the driver for this booking and is still counted as theirs.
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_seat from public.ledger_entries
        where booking_id = p_booking and driver_id = v_driver and account = 'driver_available';
    end if;
    if v_seat < 0 then v_seat := 0; end if;
    if p_outcome = 'refund_all' then
      select coalesce(sum(credit_kobo - debit_kobo), 0) into v_fee from public.ledger_entries
        where booking_id = p_booking and account = 'platform_fees';
      if v_fee < 0 then v_fee := 0; end if;
    end if;
    if v_seat + v_fee > 0 then
      if v_seat > 0 then
        insert into public.ledger_entries (txn_id, account, driver_id, booking_id, payment_id, debit_kobo)
          values (v_txn, case when v_b.released_at is null then 'driver_payable' else 'driver_available' end,
                  v_driver, p_booking, v_b.payment_id, v_seat);
      end if;
      if v_fee > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, debit_kobo)
          values (v_txn, 'platform_fees', p_booking, v_b.payment_id, v_fee);
      end if;
      insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
        values (v_txn, 'refund_payable', p_booking, v_b.payment_id, v_seat + v_fee);
      select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
        from public.ledger_entries where txn_id = v_txn;
      if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    end if;
  end if;

  update public.bookings
    set disputed_at = null, dispute_outcome = p_outcome, dispute_resolved_at = p_now,
        released_at = case when p_outcome <> 'release' and released_at is null then p_now else released_at end
    where id = p_booking;
  update public.reports
    set status = 'resolved', resolution = 'dispute:' || p_outcome, resolved_by = p_admin, resolved_at = p_now
    where booking_id = p_booking and is_dispute and status = 'open';
  insert into public.admin_audit_log (admin_id, action, target_id, details)
    values (p_admin, 'dispute_resolved', p_booking,
            jsonb_build_object('outcome', p_outcome, 'seat_refunded_kobo', v_seat, 'fee_refunded_kobo', v_fee));
end;
$$;


-- One transaction: verify the active admin, refuse self and admin targets, lock the profile, change status
-- (remove also clears is_admin and stops the user's trips with refunds), audit. warn changes nothing but is audited.
-- Returns {action, name_known}; the caller sends notifications afterwards. Errors: NOT_ADMIN, BAD_ACTION, SELF, TARGET_ADMIN, NOT_FOUND.
create function public.set_user_status(p_admin uuid, p_user uuid, p_action text, p_note text, p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_target record;
  v_stopped int := 0;
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if p_action is null or p_action not in ('warn', 'pause', 'remove', 'reactivate') then raise exception 'BAD_ACTION'; end if;
  if p_admin = p_user then raise exception 'SELF'; end if;
  select id, is_admin into v_target from public.profiles where id = p_user for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_target.is_admin then raise exception 'TARGET_ADMIN'; end if;
  if p_action = 'pause' then
    update public.profiles set status = 'paused' where id = p_user;
  elsif p_action = 'reactivate' then
    update public.profiles set status = 'active' where id = p_user;
  elsif p_action = 'remove' then
    update public.profiles set status = 'removed', is_admin = false where id = p_user;
    v_stopped := public.stop_user_trips(p_user, p_now);
  end if;
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'user_' || p_action, p_user, jsonb_build_object('note', left(coalesce(p_note, ''), 500), 'trips_stopped', v_stopped), p_now);
  return jsonb_build_object('action', p_action, 'trips_stopped', v_stopped);
end;
$$;
revoke all on function public.set_user_status(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.set_user_status(uuid, uuid, text, text, timestamptz) to service_role;
