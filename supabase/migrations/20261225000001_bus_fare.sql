alter table public.pricing_settings
  add column bus_fare_per_km_kobo int not null default 6000 check (bus_fare_per_km_kobo > 0);
