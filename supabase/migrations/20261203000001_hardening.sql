-- Phase 1 hardening: storage lockdown and user-deletion cascades.

-- 1. Documents are uploaded by the server with the service role only.
drop policy if exists driver_docs_owner_insert on storage.objects;

update storage.buckets
  set file_size_limit = 8 * 1024 * 1024,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  where id = 'driver-docs';
update storage.buckets
  set file_size_limit = 2 * 1024 * 1024,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
  where id = 'avatars';

-- 2. Deleting a user removes their rows; audit rows are kept without the admin.
alter table public.verification_attempts
  drop constraint verification_attempts_user_id_fkey,
  add constraint verification_attempts_user_id_fkey
    foreign key (user_id) references public.profiles on delete cascade;

alter table public.driver_applications
  drop constraint driver_applications_user_id_fkey,
  add constraint driver_applications_user_id_fkey
    foreign key (user_id) references public.profiles on delete cascade,
  drop constraint driver_applications_reviewed_by_fkey,
  add constraint driver_applications_reviewed_by_fkey
    foreign key (reviewed_by) references public.profiles on delete set null;

alter table public.admin_audit_log
  alter column admin_id drop not null,
  drop constraint admin_audit_log_admin_id_fkey,
  add constraint admin_audit_log_admin_id_fkey
    foreign key (admin_id) references public.profiles on delete set null;
