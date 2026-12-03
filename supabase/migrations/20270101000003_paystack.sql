-- Phase 5 task 4: Paystack. A transfer recipient is created once per bank account and its code cached on the driver's
-- application, which holds the bank details. The code is only valid for the account it was made for, so it is stored
-- only while the row still has those details, and cleared whenever they change.

alter table public.driver_applications add column paystack_recipient_code text;

-- Caches a recipient code on the application(s) whose bank details still match. Service only (payout runner).
create function public.set_paystack_recipient(p_bank_code text, p_account_number text, p_recipient_code text) returns void
language sql security definer set search_path = '' as $$
  update public.driver_applications
    set paystack_recipient_code = p_recipient_code
    where bank_code = p_bank_code and bank_account_number = p_account_number;
$$;
revoke all on function public.set_paystack_recipient(text, text, text) from public, anon, authenticated;
grant execute on function public.set_paystack_recipient(text, text, text) to service_role;

-- New bank details invalidate the cached recipient code (whatever path changed them).
create function public.clear_paystack_recipient() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.bank_code is distinct from old.bank_code
     or new.bank_account_number is distinct from old.bank_account_number
     or new.bank_account_name is distinct from old.bank_account_name then
    new.paystack_recipient_code := null;
  end if;
  return new;
end;
$$;
revoke all on function public.clear_paystack_recipient() from public, anon, authenticated;
grant execute on function public.clear_paystack_recipient() to service_role;

create trigger driver_applications_clear_paystack_recipient
  before update of bank_code, bank_account_number, bank_account_name on public.driver_applications
  for each row execute function public.clear_paystack_recipient();
