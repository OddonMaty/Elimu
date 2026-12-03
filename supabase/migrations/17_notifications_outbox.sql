-- =====================================================================
-- 17_notifications_outbox.sql : file de notifications (e-mail, WhatsApp, SMS)
--  * les événements métier écrivent dans notifications_outbox (par triggers et fonctions serveur) ;
--  * la fonction Edge « process-outbox » envoie les messages (e-mail via Resend ; WhatsApp et SMS
--    restent en attente tant qu'aucun canal n'est configuré) ;
--  * consentement du candidat : notify_email (par défaut) et notify_whatsapp (explicite).
-- =====================================================================

alter table public.application_dossiers
  add column if not exists notify_email boolean not null default true,
  add column if not exists notify_whatsapp boolean not null default false;

create table if not exists public.notifications_outbox (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references public.schools(id) on delete cascade,
  event_type varchar(60) not null,
  channel varchar(20) not null check (channel in ('email', 'whatsapp', 'sms')),
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  payload jsonb not null default '{}'::jsonb,
  status varchar(20) not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  last_error text,
  scheduled_at timestamptz not null default now(),
  sent_at timestamptz,
  related_table varchar(60),
  related_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_outbox_pending on public.notifications_outbox (status, scheduled_at);
create index if not exists idx_outbox_school on public.notifications_outbox (school_id, created_at desc);

alter table public.notifications_outbox enable row level security;
revoke all on public.notifications_outbox from anon, authenticated;
grant select on public.notifications_outbox to authenticated;
drop policy if exists outbox_select_staff on public.notifications_outbox;
create policy outbox_select_staff on public.notifications_outbox for select to authenticated
  using (school_id = public.get_user_school_id() and public.is_school_staff());

-- Mise en file (réservée au serveur) --------------------------------------------------------
create or replace function public.enqueue_notification(
  p_school uuid, p_event text, p_channel text, p_name text, p_email text, p_phone text,
  p_payload jsonb, p_related_table text, p_related_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_channel = 'email' and (p_email is null or btrim(p_email) = '') then return; end if;
  if p_channel in ('whatsapp', 'sms') and (p_phone is null or btrim(p_phone) = '') then return; end if;
  insert into public.notifications_outbox
    (school_id, event_type, channel, recipient_name, recipient_email, recipient_phone, payload, related_table, related_id)
  values
    (p_school, p_event, p_channel, p_name, nullif(btrim(p_email), ''), nullif(btrim(p_phone), ''), coalesce(p_payload, '{}'::jsonb), p_related_table, p_related_id);
end $$;
revoke all on function public.enqueue_notification(uuid, text, text, text, text, text, jsonb, text, uuid) from public, anon, authenticated;

-- Alerte envoyée par e-mail à la direction et au secrétariat de l'école
create or replace function public.enqueue_for_school_staff(
  p_school uuid, p_event text, p_payload jsonb, p_related_table text, p_related_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  for r in select name, email from public.users where school_id = p_school and role in ('direction', 'secretariat') loop
    perform public.enqueue_notification(p_school, p_event, 'email', r.name, r.email, null, p_payload, p_related_table, p_related_id);
  end loop;
end $$;
revoke all on function public.enqueue_for_school_staff(uuid, text, jsonb, text, uuid) from public, anon, authenticated;

-- Événements ------------------------------------------------------------------------------
create or replace function public.trg_notify_application_received()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform public.enqueue_for_school_staff(new.school_id, 'application_received',
    jsonb_build_object('application_id', new.id, 'applicant_name', new.applicant_first_name || ' ' || new.applicant_last_name,
                       'target_class', new.target_class, 'target_section', new.target_section),
    'application_dossiers', new.id);
  return new;
end $$;
revoke all on function public.trg_notify_application_received() from public, anon, authenticated;
drop trigger if exists trg_notify_application_received on public.application_dossiers;
create trigger trg_notify_application_received after insert on public.application_dossiers
  for each row execute function public.trg_notify_application_received();

create or replace function public.trg_notify_application_rejected()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_school text;
  v_payload jsonb;
begin
  if new.status = 'REJETE' and old.status is distinct from 'REJETE' then
    select name into v_school from public.schools where id = new.school_id;
    v_payload := jsonb_build_object('application_id', new.id, 'school_name', v_school,
                   'applicant_name', new.applicant_first_name || ' ' || new.applicant_last_name,
                   'reason', new.review_notes);
    if new.notify_email then
      perform public.enqueue_notification(new.school_id, 'application_rejected', 'email', new.parent_name, new.parent_email, null, v_payload, 'application_dossiers', new.id);
    end if;
    if new.notify_whatsapp then
      perform public.enqueue_notification(new.school_id, 'application_rejected', 'whatsapp', new.parent_name, null, new.parent_phone, v_payload, 'application_dossiers', new.id);
    end if;
  end if;
  return new;
end $$;
revoke all on function public.trg_notify_application_rejected() from public, anon, authenticated;
drop trigger if exists trg_notify_application_rejected on public.application_dossiers;
create trigger trg_notify_application_rejected after update of status on public.application_dossiers
  for each row execute function public.trg_notify_application_rejected();

create or replace function public.trg_notify_application_payment_declared()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.payment_declared_at is not null and new.payment_declared_at is distinct from old.payment_declared_at then
    perform public.enqueue_for_school_staff(new.school_id, 'application_payment_declared',
      jsonb_build_object('application_id', new.id, 'applicant_name', new.applicant_first_name || ' ' || new.applicant_last_name,
                         'reference', new.payment_reference),
      'application_dossiers', new.id);
  end if;
  return new;
end $$;
revoke all on function public.trg_notify_application_payment_declared() from public, anon, authenticated;
drop trigger if exists trg_notify_application_payment_declared on public.application_dossiers;
create trigger trg_notify_application_payment_declared after update of payment_declared_at on public.application_dossiers
  for each row execute function public.trg_notify_application_payment_declared();

create or replace function public.trg_notify_invoice_payment_declared()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.payment_declared_at is not null and new.payment_declared_at is distinct from old.payment_declared_at then
    perform public.enqueue_for_school_staff(new.school_id, 'invoice_payment_declared',
      jsonb_build_object('invoice_id', new.id, 'invoice_number', new.invoice_number, 'student_name', new.student_name,
                         'amount_usd', new.amount_usd, 'method', new.payment_declared_method, 'reference', new.payment_declared_reference),
      'tuition_invoices', new.id);
  end if;
  return new;
end $$;
revoke all on function public.trg_notify_invoice_payment_declared() from public, anon, authenticated;
drop trigger if exists trg_notify_invoice_payment_declared on public.tuition_invoices;
create trigger trg_notify_invoice_payment_declared after update of payment_declared_at on public.tuition_invoices
  for each row execute function public.trg_notify_invoice_payment_declared();

-- Invitation du parent après approbation : le message contient le code d'activation ------------
create or replace function public.invite_or_link_parent(
  p_school_id uuid, p_student_id uuid, p_parent_name character varying,
  p_parent_phone character varying, p_parent_email character varying, p_code character varying)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_parent record;
  v_code text;
  v_school text;
  v_student text;
  v_whatsapp boolean;
  v_payload jsonb;
begin
  if p_school_id is distinct from public.get_user_school_id() or not public.is_school_staff() then
    raise exception 'Non autorisé pour cette école';
  end if;
  select first_name || ' ' || last_name into v_student from public.students where id = p_student_id and school_id = p_school_id;
  if v_student is null then
    raise exception 'Élève introuvable dans cette école';
  end if;
  select name into v_school from public.schools where id = p_school_id;

  -- WhatsApp seulement si le parent l'a accepté dans son dossier de candidature
  select coalesce(bool_or(notify_whatsapp), false) into v_whatsapp
    from public.application_dossiers
   where school_id = p_school_id and lower(parent_email) = lower(p_parent_email);

  select * into v_parent from public.users
   where lower(email) = lower(p_parent_email) and school_id = p_school_id and role = 'parent';

  if found then
    update public.users
       set children_ids = case
             when coalesce(children_ids, '[]'::jsonb) @> to_jsonb(p_student_id) then coalesce(children_ids, '[]'::jsonb)
             else coalesce(children_ids, '[]'::jsonb) || jsonb_build_array(p_student_id)
           end
     where id = v_parent.id;
    v_payload := jsonb_build_object('school_name', v_school, 'student_name', v_student, 'parent_name', p_parent_name);
    perform public.enqueue_notification(p_school_id, 'parent_child_linked', 'email', p_parent_name, p_parent_email, null, v_payload, 'students', p_student_id);
    if v_whatsapp then
      perform public.enqueue_notification(p_school_id, 'parent_child_linked', 'whatsapp', p_parent_name, null, p_parent_phone, v_payload, 'students', p_student_id);
    end if;
    return jsonb_build_object('action', 'linked',
      'message', 'Le compte parent existant a été mis à jour avec le nouvel élève.');
  end if;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.account_invitations (code, role, school_id, intended_name, intended_email, intended_phone, student_id)
  values (v_code, 'parent', p_school_id, p_parent_name, p_parent_email, p_parent_phone, p_student_id);

  v_payload := jsonb_build_object('school_name', v_school, 'student_name', v_student, 'parent_name', p_parent_name, 'code', v_code);
  perform public.enqueue_notification(p_school_id, 'parent_invited', 'email', p_parent_name, p_parent_email, null, v_payload, 'students', p_student_id);
  if v_whatsapp then
    perform public.enqueue_notification(p_school_id, 'parent_invited', 'whatsapp', p_parent_name, null, p_parent_phone, v_payload, 'students', p_student_id);
  end if;

  return jsonb_build_object('action', 'invited', 'code', v_code, 'message', 'Nouvelle invitation générée.');
end $$;

-- Récupération des messages à envoyer (utilisée uniquement par la fonction Edge, rôle service) ----
create or replace function public.claim_notifications(p_limit integer default 20)
returns setof public.notifications_outbox
language sql security definer set search_path = ''
as $$
  update public.notifications_outbox o
     set status = 'sending', attempts = o.attempts + 1
   where o.id in (
     select id from public.notifications_outbox
      where status = 'pending' and scheduled_at <= now()
      order by created_at
      limit p_limit
      for update skip locked)
  returning o.*;
$$;
revoke all on function public.claim_notifications(integer) from public, anon, authenticated;
grant execute on function public.claim_notifications(integer) to service_role;
