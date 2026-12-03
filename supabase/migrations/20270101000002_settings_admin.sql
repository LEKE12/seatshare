-- Phase 5 task 3: staff edit pricing and policy settings. Only allow-listed columns can change;
-- the tables' check constraints remain the final guard on the values.
create function public.admin_update_settings(p_admin uuid, p_table text, p_values jsonb, p_now timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_allowed text[];
  v_table text;
  v_key text;
  v_set text := '';
  v_old jsonb;
  v_new jsonb;
  v_changes jsonb := '{}'::jsonb;
begin
  if not public._is_active_admin(p_admin) then raise exception 'NOT_ADMIN'; end if;
  if p_table = 'pricing' then
    v_table := 'pricing_settings';
    v_allowed := array['rate_per_km_kobo', 'band_min_pct', 'band_max_pct', 'rounding_kobo', 'min_seat_price_kobo',
      'booking_fee_kobo', 'search_radius_m', 'hold_minutes', 'bus_fare_per_km_kobo'];
  elsif p_table = 'policy' then
    v_table := 'policy_settings';
    v_allowed := array['passenger_full_refund_hours', 'passenger_half_refund_hours', 'passenger_half_refund_pct',
      'driver_strike_hours', 'driver_fee_hours', 'driver_late_cancel_fee_kobo', 'strikes_to_pause', 'strike_window_days',
      'release_after_minutes', 'payout_min_kobo', 'no_show_wait_minutes', 'no_show_radius_m', 'request_expiry_minutes',
      'start_window_minutes', 'driver_no_show_after_minutes', 'auto_end_after_minutes', 'unconfirmed_release_hours',
      'rating_window_days', 'low_rating_max', 'location_stale_seconds', 'boarding_max_wrong', 'boarding_lock_minutes',
      'problem_window_minutes'];
  else
    raise exception 'UNKNOWN_TABLE';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' or p_values = '{}'::jsonb then
    raise exception 'NO_VALUES';
  end if;
  for v_key in select jsonb_object_keys(p_values) loop
    if not (v_key = any (v_allowed)) then raise exception 'UNKNOWN_SETTING'; end if;
    if jsonb_typeof(p_values -> v_key) <> 'number' or (p_values ->> v_key) !~ '^[0-9]{1,15}$' then
      raise exception 'BAD_VALUE';
    end if;
    v_set := v_set || format('%I = %s, ', v_key, ((p_values ->> v_key)::bigint)::text);
  end loop;

  execute format('select to_jsonb(t) from public.%I t where id = 1 for update', v_table) into v_old;
  if v_old is null then raise exception 'NO_SETTINGS'; end if;
  execute format('update public.%I set %s updated_at = $1 where id = 1', v_table, v_set) using p_now;
  execute format('select to_jsonb(t) from public.%I t where id = 1', v_table) into v_new;

  for v_key in select jsonb_object_keys(p_values) loop
    if v_old -> v_key is distinct from v_new -> v_key then
      v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object('old', v_old -> v_key, 'new', v_new -> v_key));
    end if;
  end loop;
  if v_changes = '{}'::jsonb then return; end if;
  insert into public.admin_audit_log (admin_id, action, target_id, details, created_at)
    values (p_admin, 'settings_update', p_admin, jsonb_build_object('table', p_table, 'changes', v_changes), p_now);
end $$;

revoke all on function public.admin_update_settings(uuid, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_update_settings(uuid, text, jsonb, timestamptz) to service_role;
