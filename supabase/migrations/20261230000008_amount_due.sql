-- Phase 4 task 7 fix: what a company owes on its open invoices, as one aggregate (the billing summary reads only the latest 24).
create function public.company_open_invoices_due(p_company uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount_due_kobo), 0)::bigint from public.company_invoices
  where company_id = p_company and status = 'open';
$$;
revoke all on function public.company_open_invoices_due(uuid) from public, anon, authenticated;
grant execute on function public.company_open_invoices_due(uuid) to service_role;
