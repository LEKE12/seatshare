-- Phase 3 task 1: money records can never be deleted by deleting a user.
-- Accounts that touched money are anonymised instead (anonymise_user), so the ledger survives.

alter table public.payments
  drop constraint payments_passenger_id_fkey,
  add constraint payments_passenger_id_fkey
    foreign key (passenger_id) references public.profiles on delete restrict;

alter table public.bookings
  drop constraint bookings_payment_id_fkey,
  drop constraint bookings_trip_instance_id_fkey,
  drop constraint bookings_passenger_id_fkey,
  add constraint bookings_payment_id_fkey
    foreign key (payment_id) references public.payments on delete restrict,
  add constraint bookings_trip_instance_id_fkey
    foreign key (trip_instance_id) references public.trip_instances on delete restrict,
  add constraint bookings_passenger_id_fkey
    foreign key (passenger_id) references public.profiles on delete restrict;

alter table public.ledger_entries
  drop constraint ledger_entries_payment_id_fkey,
  drop constraint ledger_entries_booking_id_fkey,
  drop constraint ledger_entries_driver_id_fkey,
  add constraint ledger_entries_payment_id_fkey
    foreign key (payment_id) references public.payments on delete restrict,
  add constraint ledger_entries_booking_id_fkey
    foreign key (booking_id) references public.bookings on delete restrict,
  add constraint ledger_entries_driver_id_fkey
    foreign key (driver_id) references public.profiles on delete restrict;

-- Stops a user's trips and cancels their future scheduled departures that nobody holds a seat on.
-- Live booking = confirmed, or pending_payment with an unexpired hold.
create function public.stop_user_trips(p_user uuid, p_now timestamptz) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_cancelled int;
begin
  update public.trips set status = 'stopped' where driver_id = p_user and status <> 'stopped';
  update public.trip_instances i set status = 'cancelled'
  where i.trip_id in (select t.id from public.trips t where t.driver_id = p_user)
    and i.status = 'scheduled'
    and i.departure_at > p_now
    and not exists (
      select 1 from public.bookings b
      where b.trip_instance_id = i.id
        and (b.status = 'confirmed' or (b.status = 'pending_payment' and b.hold_expires_at > p_now))
    );
  get diagnostics v_cancelled = row_count;
  return v_cancelled;
end;
$$;

create function public.anonymise_user(p_user uuid, p_now timestamptz) returns void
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
  -- keep the car (past bookings show it) and bank details (outstanding payouts); drop identifying bits
  update public.driver_applications set plate = 'REMOVED-' || left(p_user::text, 8), licence_number = null
    where user_id = p_user;
  delete from public.driver_documents
    where application_id in (select id from public.driver_applications where user_id = p_user);
  delete from public.verification_attempts where user_id = p_user;
  perform public.stop_user_trips(p_user, p_now);
end;
$$;

revoke execute on function public.stop_user_trips(uuid, timestamptz), public.anonymise_user(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.stop_user_trips(uuid, timestamptz), public.anonymise_user(uuid, timestamptz) to service_role;
