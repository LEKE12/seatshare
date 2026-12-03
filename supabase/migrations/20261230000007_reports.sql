-- Phase 4 task 7: company portal reports. One row per company booking departing in a Lagos month ('YYYY-MM'); the usage page,
-- the home summary and the CSV all aggregate this same set in SQL, so they cannot drift apart.
--
-- company_paid_kobo is what the company is actually charged for the booking:
--   released booking                       → net company ledger postings (release share minus any dispute refund)
--   unreleased and per _subsidy_charged    → subsidy_kobo (what it will be charged)
--   otherwise                              → 0
-- staff_paid_kobo is what the passenger paid net of refunds: seat − subsidy − refund_payable credits for the booking (never
-- below 0; 0 for refund_due). Booking fees are ₦0 on group bookings, so they are not part of it.
-- Never-confirmed bookings (pending_payment, expired, payment_failed) are not rides and are left out.

create function public.company_rides_report(p_company uuid, p_month text, p_now timestamptz)
returns table (
  booking_id uuid, passenger_id uuid, staff_name text, departure_at timestamptz, route text,
  seat_kobo bigint, company_paid_kobo bigint, staff_paid_kobo bigint, status text, is_ride boolean
)
language sql stable security definer set search_path = '' as $$
  select b.id, b.passenger_id,
    btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
    i.departure_at,
    coalesce(pu.name, '') || ' → ' || coalesce(dr.name, ''),
    b.seat_price_kobo::bigint,
    (case
       when b.released_at is not null then
         coalesce((select sum(l.debit_kobo - l.credit_kobo) from public.ledger_entries l
                   where l.booking_id = b.id and l.account in ('company_prepaid', 'company_receivable')), 0)
       when b.subsidy_kobo > 0 and public._subsidy_charged(b.status, b.hold_expires_at, p_now) then b.subsidy_kobo
       else 0
     end)::bigint,
    (case when b.status = 'refund_due' then 0 else
       greatest(0, b.seat_price_kobo - b.subsidy_kobo
         - coalesce((select sum(l.credit_kobo - l.debit_kobo) from public.ledger_entries l
                     where l.booking_id = b.id and l.account = 'refund_payable'), 0))
     end)::bigint,
    b.status,
    b.status in ('requested', 'confirmed', 'boarded', 'not_boarded', 'completed', 'no_show')
  from public.bookings b
  join public.trip_instances i on i.id = b.trip_instance_id
  join public.profiles p on p.id = b.passenger_id
  left join public.trip_stops pu on pu.trip_id = i.trip_id and pu.position = b.pickup_position
  left join public.trip_stops dr on dr.trip_id = i.trip_id and dr.position = b.dropoff_position
  where b.company_id = p_company
    and b.status not in ('pending_payment', 'expired', 'payment_failed')
    and to_char(i.departure_at at time zone 'Africa/Lagos', 'YYYY-MM') = p_month;
$$;

-- Per person: rides and what the company is charged, with the monthly cap. Includes active staff with no rides.
create function public.company_usage_by_staff(p_company uuid, p_month text, p_now timestamptz)
returns table (staff_id uuid, staff_name text, rides bigint, subsidy_kobo bigint, cap_kobo bigint)
language sql stable security definer set search_path = '' as $$
  with r as (
    select x.passenger_id, count(*) filter (where x.is_ride) as rides, coalesce(sum(x.company_paid_kobo), 0) as paid
    from public.company_rides_report(p_company, p_month, p_now) x group by x.passenger_id
  ), people as (
    select m.user_id as id from public.company_members m where m.company_id = p_company and m.status = 'active'
    union select r.passenger_id from r
  )
  select pe.id, btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
    coalesce(r.rides, 0)::bigint, coalesce(r.paid, 0)::bigint,
    (select s.monthly_cap_kobo from public.company_subsidy_rules s where s.company_id = p_company)::bigint
  from people pe
  join public.profiles p on p.id = pe.id
  left join r on r.passenger_id = pe.id
  order by 3 desc, 2, 1;
$$;

-- The home summary: this month's rides and what the company is charged, in one aggregate.
create function public.company_month_summary(p_company uuid, p_month text, p_now timestamptz)
returns table (rides bigint, subsidy_kobo bigint)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where x.is_ride)::bigint, coalesce(sum(x.company_paid_kobo), 0)::bigint
  from public.company_rides_report(p_company, p_month, p_now) x;
$$;

revoke all on function public.company_rides_report(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.company_usage_by_staff(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.company_month_summary(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.company_rides_report(uuid, text, timestamptz) to service_role;
grant execute on function public.company_usage_by_staff(uuid, text, timestamptz) to service_role;
grant execute on function public.company_month_summary(uuid, text, timestamptz) to service_role;
