-- Owner decision (pilot-ready §7.6/§7.7): a dispute refund before release frees the staff member's monthly cap.
-- Before release the company has paid nothing for either refund outcome, so the whole subsidy is freed. A refund AFTER
-- release still counts (Phase 4 ruling).

alter table public.bookings add column refunded_before_release boolean not null default false;

-- resolve_dispute marked such a booking by setting released_at = dispute_resolved_at with nothing released.
update public.bookings set refunded_before_release = true
  where dispute_outcome in ('refund_seat', 'refund_all') and subsidy_released_kobo = 0
    and released_at is not null and released_at = dispute_resolved_at;

-- ---------- _subsidy_committed ----------
-- Redefined from 20261230000009_phase4_review_fixes.sql. Only change: the refunded_before_release branch.
--
-- INVARIANT (shared by _subsidy_charged, _subsidy_share and this function): the monthly cap and the prepaid reservation hold
-- exactly what release will charge the company. Any change to which statuses release charges, or how much, must change
-- _subsidy_committed with it.
--
--   subsidy 0                                  → 0
--   disputed and refunded before release       → 0 (release never ran; the company paid nothing)
--   cancelled_by_passenger, released           → subsidy_released_kobo (what the ledger posted at release)
--   cancelled_by_passenger, not yet released   → _subsidy_share for the stored cancel tier and the driver_payable balance
--                                                (0 for a full refund; the same figure release_booking will post)
--   charged per _subsidy_charged               → subsidy_kobo
--   anything else                              → 0
create or replace function public._subsidy_committed(p_b public.bookings, p_now timestamptz) returns bigint
language sql stable security definer set search_path = '' as $$
  select case
    when p_b.subsidy_kobo <= 0 then 0
    when p_b.refunded_before_release then 0
    when p_b.status = 'cancelled_by_passenger' and p_b.released_at is not null then p_b.subsidy_released_kobo
    when p_b.status = 'cancelled_by_passenger' then
      public._subsidy_share(p_b.status, p_b.seat_price_kobo, p_b.subsidy_kobo,
        coalesce((select sum(l.credit_kobo - l.debit_kobo) from public.ledger_entries l
                  where l.booking_id = p_b.id and l.account = 'driver_payable'), 0)::bigint,
        p_b.cancel_refund_tier)
    when public._subsidy_charged(p_b.status, p_b.hold_expires_at, p_now) then p_b.subsidy_kobo
    else 0
  end::bigint;
$$;
revoke all on function public._subsidy_committed(public.bookings, timestamptz) from public, anon, authenticated;
grant execute on function public._subsidy_committed(public.bookings, timestamptz) to service_role;

-- ---------- resolve_dispute ----------
-- Redefined from 20261230000005_subsidy_release.sql. Only change: the final bookings update also sets
-- refunded_before_release (the right-hand side reads the pre-update row).
create or replace function public.resolve_dispute(p_booking uuid, p_admin uuid, p_outcome text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_b record;
  v_driver uuid;
  v_seat bigint := 0;
  v_fee bigint := 0;
  v_co_rec bigint := 0;
  v_co_pre bigint := 0;
  v_passenger bigint := 0;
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
    if v_b.released_at is not null and v_b.company_id is not null then
      -- What the company paid for this booking and has not had back.
      select coalesce(sum(debit_kobo - credit_kobo), 0) into v_co_rec from public.ledger_entries
        where booking_id = p_booking and account = 'company_receivable';
      select coalesce(sum(debit_kobo - credit_kobo), 0) into v_co_pre from public.ledger_entries
        where booking_id = p_booking and account = 'company_prepaid';
      v_co_rec := least(greatest(v_co_rec, 0), v_seat);
      v_co_pre := least(greatest(v_co_pre, 0), v_seat - v_co_rec);
    end if;
    v_passenger := v_seat - v_co_rec - v_co_pre;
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
      if v_passenger + v_fee > 0 then
        insert into public.ledger_entries (txn_id, account, booking_id, payment_id, credit_kobo)
          values (v_txn, 'refund_payable', p_booking, v_b.payment_id, v_passenger + v_fee);
      end if;
      if v_co_rec > 0 then
        insert into public.ledger_entries (txn_id, account, company_id, booking_id, credit_kobo)
          values (v_txn, 'company_receivable', v_b.company_id, p_booking, v_co_rec);
      end if;
      if v_co_pre > 0 then
        insert into public.ledger_entries (txn_id, account, company_id, booking_id, credit_kobo)
          values (v_txn, 'company_prepaid', v_b.company_id, p_booking, v_co_pre);
      end if;
      select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
        from public.ledger_entries where txn_id = v_txn;
      if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
    end if;
  end if;

  update public.bookings
    set disputed_at = null, dispute_outcome = p_outcome, dispute_resolved_at = p_now,
        released_at = case when p_outcome <> 'release' and released_at is null then p_now else released_at end,
        refunded_before_release = (p_outcome <> 'release' and released_at is null)
    where id = p_booking;
  update public.reports
    set status = 'resolved', resolution = 'dispute:' || p_outcome, resolved_by = p_admin, resolved_at = p_now
    where booking_id = p_booking and is_dispute and status = 'open';
  insert into public.admin_audit_log (admin_id, action, target_id, details)
    values (p_admin, 'dispute_resolved', p_booking,
            jsonb_build_object('outcome', p_outcome, 'seat_refunded_kobo', v_passenger, 'fee_refunded_kobo', v_fee,
                               'company_refunded_kobo', v_co_rec + v_co_pre));
end;
$$;

revoke all on function public.resolve_dispute(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.resolve_dispute(uuid, uuid, text, timestamptz) to service_role;
