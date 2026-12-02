-- Align trip visibility with search_trips/instance_detail: non-owners only see trips whose driver's account is active.
create function public.driver_is_active(p_driver uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.status = 'active' from public.profiles p where p.id = p_driver), false);
$$;
revoke all on function public.driver_is_active(uuid) from public;
grant execute on function public.driver_is_active(uuid) to anon, authenticated, service_role;

drop policy trips_select on public.trips;
create policy trips_select on public.trips
  for select to anon, authenticated
  using (
    driver_id = (select auth.uid())
    or (
      status = 'active'
      and public.driver_is_active(driver_id)
      and (
        not women_only
        or public.is_verified_woman()
      )
    )
  );

create or replace function public.can_view_trip(p_user uuid, p_trip uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip
      and (
        t.driver_id = p_user
        or (
          t.status = 'active'
          and public.driver_is_active(t.driver_id)
          and (
            not t.women_only
            or coalesce((select p.gender = 'female' and p.verification_status = 'verified' from public.profiles p where p.id = p_user), false)
          )
        )
      )
  );
$$;
