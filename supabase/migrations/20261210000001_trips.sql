-- Phase 2: trips area. Task 3 adds postgis + pricing_settings; Task 4 appends trips tables.
create extension if not exists postgis with schema extensions;

create table public.pricing_settings (
  id int primary key default 1 check (id = 1),
  rate_per_km_kobo int not null check (rate_per_km_kobo > 0),
  band_min_pct int not null check (band_min_pct > 0),
  band_max_pct int not null check (band_max_pct >= band_min_pct),
  rounding_kobo int not null check (rounding_kobo > 0),
  min_seat_price_kobo int not null check (min_seat_price_kobo >= 0),
  booking_fee_kobo int not null check (booking_fee_kobo >= 0),
  search_radius_m int not null check (search_radius_m > 0),
  hold_minutes int not null check (hold_minutes > 0),
  updated_at timestamptz not null default now()
);

insert into public.pricing_settings
  (id, rate_per_km_kobo, band_min_pct, band_max_pct, rounding_kobo, min_seat_price_kobo,
   booking_fee_kobo, search_radius_m, hold_minutes)
values (1, 4000, 70, 120, 5000, 5000, 10000, 2000, 15);

alter table public.pricing_settings enable row level security;
create policy pricing_settings_select on public.pricing_settings
  for select to anon, authenticated using (true);
