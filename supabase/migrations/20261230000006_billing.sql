-- Phase 4 task 6: billing. Prepaid top-ups, monthly invoices (fee + informational subsidy), paying invoices by checkout or by a
-- platform admin's "Mark paid". The company ledger accounts came in 20261230000004, ledger_entries.company_payment_id (and the
-- paystack_cash rule that accepts it) in 20261230000005; its foreign key comes here.

-- ---------- schema ----------

create table public.company_invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete restrict,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  fee_kobo bigint not null check (fee_kobo >= 0),
  subsidy_kobo bigint not null check (subsidy_kobo >= 0),
  total_kobo bigint not null check (total_kobo >= 0),
  paid_from_prepaid_kobo bigint not null default 0 check (paid_from_prepaid_kobo >= 0),
  amount_due_kobo bigint not null check (amount_due_kobo >= 0),
  status text not null check (status in ('open', 'paid', 'void')),
  issued_at timestamptz not null,
  due_at timestamptz not null,
  paid_at timestamptz,
  notified_at timestamptz,
  unique (company_id, month)
);

create table public.company_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete restrict,
  reference text not null unique,
  kind text not null check (kind in ('topup', 'invoice')),
  invoice_id uuid references public.company_invoices on delete restrict,
  amount_kobo bigint not null check (amount_kobo > 0),
  provider text not null check (length(provider) > 0),
  status text not null default 'initialized' check (status in ('initialized', 'success', 'failed')),
  failure_reason text,
  started_by uuid references public.profiles on delete set null,
  note text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'invoice') = (invoice_id is not null))
);
create index company_payments_company_idx on public.company_payments (company_id, created_at desc);
create index company_payments_invoice_idx on public.company_payments (invoice_id) where invoice_id is not null;

alter table public.ledger_entries add constraint ledger_entries_company_payment_fk
  foreign key (company_payment_id) references public.company_payments on delete restrict;

alter table public.company_invoices enable row level security;
alter table public.company_payments enable row level security;
revoke all on public.company_invoices, public.company_payments from anon, authenticated;
grant select on public.company_invoices, public.company_payments to authenticated;
create policy company_invoices_select on public.company_invoices for select to authenticated
  using (company_id in (select public._my_admin_company_ids()) or public.is_admin());
create policy company_payments_select on public.company_payments for select to authenticated
  using (company_id in (select public._my_admin_company_ids()) or public.is_admin());

-- ---------- helpers ----------

-- The active company the user is an active admin of (active account), or null.
create function public._admin_company(p_user uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.company_id
    from public.company_members m
    join public.companies c on c.id = m.company_id and c.status = 'active'
    join public.profiles p on p.id = m.user_id and p.status = 'active'
    where m.user_id = p_user and m.status = 'active' and m.role = 'admin';
$$;
revoke all on function public._admin_company(uuid) from public, anon, authenticated;
grant execute on function public._admin_company(uuid) to service_role;

-- Credit-side balance of a company account (company_prepaid grows by credit; company_receivable is negative while owed).
create function public._company_balance(p_company uuid, p_account text) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(credit_kobo - debit_kobo), 0)::bigint from public.ledger_entries
    where company_id = p_company and account = p_account;
$$;
revoke all on function public._company_balance(uuid, text) from public, anon, authenticated;
grant execute on function public._company_balance(uuid, text) to service_role;

-- Posts money received for a company payment: debit paystack_cash, credit company_prepaid (top-up) or company_receivable
-- (invoice). The caller holds the payment row lock.
create function public._post_company_payment(p_payment public.company_payments, p_amount bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  insert into public.ledger_entries (txn_id, account, company_payment_id, debit_kobo)
    values (v_txn, 'paystack_cash', p_payment.id, p_amount);
  insert into public.ledger_entries (txn_id, account, company_id, company_payment_id, credit_kobo)
    values (v_txn, case when p_payment.kind = 'topup' then 'company_prepaid' else 'company_receivable' end,
            p_payment.company_id, p_payment.id, p_amount);
  select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
    from public.ledger_entries where txn_id = v_txn;
  if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
end;
$$;
revoke all on function public._post_company_payment(public.company_payments, bigint) from public, anon, authenticated;
grant execute on function public._post_company_payment(public.company_payments, bigint) to service_role;

-- ---------- payments ----------

-- A company admin starts a top-up (prepaid companies, at least ₦10,000) or the payment of an open invoice of their company
-- (the full amount due). Errors: NOT_COMPANY_ADMIN, BAD_KIND, NOT_PREPAID, TOPUP_TOO_SMALL, NO_INVOICE, INVOICE_PAID,
-- AMOUNT_CHANGED.
create function public.start_company_payment(
  p_admin uuid, p_kind text, p_amount bigint, p_invoice uuid, p_reference text, p_now timestamptz, p_provider text default 'fake'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := public._admin_company(p_admin);
  v_mode text;
  v_inv public.company_invoices;
  v_id uuid;
begin
  if v_company is null then raise exception 'NOT_COMPANY_ADMIN'; end if;
  if p_kind is null or p_kind not in ('topup', 'invoice') then raise exception 'BAD_KIND'; end if;
  select billing_mode into v_mode from public.companies where id = v_company;
  if p_kind = 'topup' then
    if v_mode <> 'prepaid' then raise exception 'NOT_PREPAID'; end if;
    if p_amount is null or p_amount < 1000000 then raise exception 'TOPUP_TOO_SMALL'; end if;
    insert into public.company_payments (company_id, reference, kind, amount_kobo, provider, started_by, created_at)
      values (v_company, p_reference, 'topup', p_amount, p_provider, p_admin, p_now) returning id into v_id;
  else
    select * into v_inv from public.company_invoices where id = p_invoice and company_id = v_company for update;
    if not found then raise exception 'NO_INVOICE'; end if;
    if v_inv.status <> 'open' then raise exception 'INVOICE_PAID'; end if;
    if p_amount is distinct from v_inv.amount_due_kobo then raise exception 'AMOUNT_CHANGED'; end if;
    insert into public.company_payments (company_id, reference, kind, invoice_id, amount_kobo, provider, started_by, created_at)
      values (v_company, p_reference, 'invoice', v_inv.id, p_amount, p_provider, p_admin, p_now) returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- Records a company payment the provider reports paid, exactly once. Captured money is always posted, at the amount the provider
-- reports (a mismatch is kept as failure_reason for follow-up), even after an earlier failure. An invoice payment marks its
-- invoice paid when it covers the amount due; a payment for an invoice that is already paid stays on company_receivable as a
-- credit against the next invoice. Returns 'not_found' | 'already_processed' | 'confirmed' | 'amount_mismatch'.
create function public.confirm_company_payment(p_reference text, p_paid bigint, p_now timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.company_payments;
  v_mismatch boolean;
begin
  select * into v_pay from public.company_payments where reference = p_reference for update;
  if not found then return 'not_found'; end if;
  if v_pay.status = 'success' or p_paid is null or p_paid <= 0 then return 'already_processed'; end if;
  -- Company before invoice: the order issue_invoice and admin_mark_invoice_paid use.
  perform 1 from public.companies where id = v_pay.company_id for update;
  v_mismatch := p_paid <> v_pay.amount_kobo;
  update public.company_payments
    set status = 'success', paid_at = p_now,
        failure_reason = case when v_mismatch then 'amount_mismatch' else null end
    where id = v_pay.id;
  perform public._post_company_payment(v_pay, p_paid);
  if v_pay.kind = 'invoice' then
    update public.company_invoices set status = 'paid', paid_at = p_now
      where id = v_pay.invoice_id and status = 'open' and amount_due_kobo <= p_paid;
  end if;
  return case when v_mismatch then 'amount_mismatch' else 'confirmed' end;
end;
$$;

-- The provider reports the charge failed: initialized → failed. A no-op otherwise.
create function public.mark_company_payment_failed(p_reference text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.company_payments set status = 'failed', failure_reason = 'provider_failed'
    where reference = p_reference and status = 'initialized';
end;
$$;

-- ---------- invoices ----------

-- Issues a company's invoice for a Lagos calendar month that is over at p_now. Idempotent per (company, month): an existing
-- invoice is returned unchanged.
--   fee:      invoice mode → debit company_receivable / credit platform_fees
--             prepaid      → debit company_prepaid up to its (raw) balance, the rest company_receivable / credit platform_fees
--   subsidy:  informational (already posted at release): the net company postings (company_prepaid + company_receivable,
--             debits − credits) of the company's bookings released in that month, so a dispute refund already made is netted
--   due:      the company_receivable balance after the fee, less what open invoices already ask for, never below 0. A credit
--             (e.g. from a dispute refund after release) stays on the ledger and reduces the next invoice.
-- Due 14 days after issue; an invoice with nothing due is issued as paid. Errors: BAD_MONTH, NO_COMPANY, MONTH_NOT_OVER.
create function public.issue_invoice(p_company uuid, p_month text, p_now timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_co public.companies;
  v_id uuid;
  v_start timestamptz;
  v_end timestamptz;
  v_fee bigint;
  v_subsidy bigint;
  v_prepaid bigint;
  v_from_prepaid bigint := 0;
  v_owed bigint;
  v_open bigint;
  v_due bigint;
  v_txn uuid := gen_random_uuid();
  v_debits bigint;
  v_credits bigint;
begin
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'BAD_MONTH'; end if;
  select * into v_co from public.companies where id = p_company for update;
  if not found then raise exception 'NO_COMPANY'; end if;
  select id into v_id from public.company_invoices where company_id = p_company and month = p_month;
  if found then return v_id; end if;
  v_start := ((p_month || '-01')::date)::timestamp at time zone 'Africa/Lagos';
  v_end := (((p_month || '-01')::date + interval '1 month')::timestamp) at time zone 'Africa/Lagos';
  if p_now < v_end then raise exception 'MONTH_NOT_OVER'; end if;

  v_fee := v_co.monthly_fee_kobo;
  if v_fee > 0 then
    if v_co.billing_mode = 'prepaid' then
      v_prepaid := public._company_balance(p_company, 'company_prepaid');
      v_from_prepaid := least(v_fee, greatest(v_prepaid, 0));
      if v_from_prepaid > 0 then
        insert into public.ledger_entries (txn_id, account, company_id, debit_kobo)
          values (v_txn, 'company_prepaid', p_company, v_from_prepaid);
      end if;
    end if;
    if v_fee - v_from_prepaid > 0 then
      insert into public.ledger_entries (txn_id, account, company_id, debit_kobo)
        values (v_txn, 'company_receivable', p_company, v_fee - v_from_prepaid);
    end if;
    insert into public.ledger_entries (txn_id, account, credit_kobo) values (v_txn, 'platform_fees', v_fee);
    select coalesce(sum(debit_kobo), 0), coalesce(sum(credit_kobo), 0) into v_debits, v_credits
      from public.ledger_entries where txn_id = v_txn;
    if v_debits <> v_credits then raise exception 'LEDGER_UNBALANCED'; end if;
  end if;

  select coalesce(sum(l.debit_kobo - l.credit_kobo), 0) into v_subsidy
    from public.ledger_entries l join public.bookings b on b.id = l.booking_id
    where l.company_id = p_company and l.account in ('company_prepaid', 'company_receivable')
      and b.company_id = p_company and b.released_at >= v_start and b.released_at < v_end;
  v_subsidy := greatest(v_subsidy, 0);
  v_owed := -public._company_balance(p_company, 'company_receivable');
  select coalesce(sum(amount_due_kobo), 0) into v_open from public.company_invoices
    where company_id = p_company and status = 'open';
  v_due := greatest(v_owed - v_open, 0);

  insert into public.company_invoices (company_id, month, fee_kobo, subsidy_kobo, total_kobo, paid_from_prepaid_kobo,
      amount_due_kobo, status, issued_at, due_at, paid_at)
    values (p_company, p_month, v_fee, v_subsidy, v_fee + v_subsidy, v_from_prepaid, v_due,
      case when v_due = 0 then 'paid' else 'open' end, p_now, p_now + interval '14 days',
      case when v_due = 0 then p_now end)
    returning id into v_id;
  return v_id;
end;
$$;

-- A platform admin records an invoice paid outside the checkout (e.g. a bank transfer): a 'manual' company payment for the
-- amount due, debit paystack_cash / credit company_receivable, invoice paid, audited. Errors: NOT_ADMIN, BAD_NOTE, NO_INVOICE,
-- INVOICE_PAID.
create function public.admin_mark_invoice_paid(p_admin uuid, p_invoice uuid, p_note text, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_inv public.company_invoices;
  v_pay public.company_payments;
  v_note text := btrim(coalesce(p_note, ''));
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if length(v_note) = 0 or length(v_note) > 500 then raise exception 'BAD_NOTE'; end if;
  select company_id into v_company from public.company_invoices where id = p_invoice;
  if not found then raise exception 'NO_INVOICE'; end if;
  perform 1 from public.companies where id = v_company for update;
  select * into v_inv from public.company_invoices where id = p_invoice for update;
  if v_inv.status <> 'open' then raise exception 'INVOICE_PAID'; end if;
  insert into public.company_payments (company_id, reference, kind, invoice_id, amount_kobo, provider, status, started_by, note,
      paid_at, created_at)
    values (v_inv.company_id, 'manual_' || replace(gen_random_uuid()::text, '-', ''), 'invoice', v_inv.id, v_inv.amount_due_kobo,
      'manual', 'success', p_admin, v_note, p_now, p_now)
    returning * into v_pay;
  perform public._post_company_payment(v_pay, v_inv.amount_due_kobo);
  update public.company_invoices set status = 'paid', paid_at = p_now where id = v_inv.id;
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'company_invoice_paid', v_inv.id,
      jsonb_build_object('company_id', v_inv.company_id, 'month', v_inv.month, 'amount_kobo', v_inv.amount_due_kobo,
                         'company_payment_id', v_pay.id, 'note', v_note), p_now);
end;
$$;

-- ---------- low balance ----------

-- Claims the prepaid companies to warn: active, available balance below ₦10,000 at p_now, not warned in the last 24 hours.
-- Marks them warned in the same statement, so overlapping runs warn once.
create function public.claim_low_balance_warnings(p_now timestamptz)
returns table (company_id uuid, available_kobo bigint)
language sql security definer set search_path = '' as $$
  with due as (
    select c.id, public.company_prepaid_available_at(c.id, p_now) as available
    from public.companies c
    where c.status = 'active' and c.billing_mode = 'prepaid'
      and (c.low_balance_warned_at is null or c.low_balance_warned_at <= p_now - interval '24 hours')
  )
  update public.companies c set low_balance_warned_at = p_now
    from due
    where c.id = due.id and due.available < 1000000
      and (c.low_balance_warned_at is null or c.low_balance_warned_at <= p_now - interval '24 hours')
  returning c.id, due.available;
$$;

revoke all on function public.start_company_payment(uuid, text, bigint, uuid, text, timestamptz, text) from public, anon, authenticated;
revoke all on function public.confirm_company_payment(text, bigint, timestamptz) from public, anon, authenticated;
revoke all on function public.mark_company_payment_failed(text) from public, anon, authenticated;
revoke all on function public.issue_invoice(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.admin_mark_invoice_paid(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_low_balance_warnings(timestamptz) from public, anon, authenticated;
grant execute on function public.start_company_payment(uuid, text, bigint, uuid, text, timestamptz, text) to service_role;
grant execute on function public.confirm_company_payment(text, bigint, timestamptz) to service_role;
grant execute on function public.mark_company_payment_failed(text) to service_role;
grant execute on function public.issue_invoice(uuid, text, timestamptz) to service_role;
grant execute on function public.admin_mark_invoice_paid(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.claim_low_balance_warnings(timestamptz) to service_role;
