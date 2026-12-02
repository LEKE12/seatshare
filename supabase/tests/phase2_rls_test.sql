begin;
select plan(4);

insert into auth.users (id, phone, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', '2348000001001', 'authenticated', 'authenticated');

-- 1. seeded row
select results_eq(
  $$select rate_per_km_kobo, band_min_pct, band_max_pct, rounding_kobo, min_seat_price_kobo,
           booking_fee_kobo, search_radius_m, hold_minutes from public.pricing_settings where id = 1$$,
  $$values (4000, 70, 120, 5000, 5000, 10000, 2000, 15)$$,
  'pricing_settings seeded'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

-- 2. authenticated cannot update
select results_eq(
  $$with u as (update public.pricing_settings set rate_per_km_kobo = 1 returning 1) select count(*)::int from u$$,
  array[0], 'authenticated cannot update pricing_settings');

-- 3. authenticated can select
select results_eq($$select count(*)::int from public.pricing_settings$$, array[1], 'authenticated can select');

reset role;
set local role anon;
set local request.jwt.claims = '';

-- 4. anon can select
select results_eq($$select count(*)::int from public.pricing_settings$$, array[1], 'anon can select');

select * from finish();
rollback;
