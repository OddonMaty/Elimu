-- =====================================================================
-- 19_application_followup.sql : suivi de candidature par le parent
--  * message de l'école au parent (distinct des notes internes du conseil de direction) ;
--  * statut « complément demandé » : le parent dépose des pièces supplémentaires depuis la page de suivi ;
--  * accusé de réception envoyé au parent avec le lien de suivi ;
--  * frais de dossier réglables par école.
-- =====================================================================

alter table public.application_dossiers
  add column if not exists parent_message text,
  add column if not exists complement_requested_at timestamptz,
  add column if not exists complement_submitted_at timestamptz,
  add column if not exists complement_note text;

alter table public.schools
  add column if not exists application_fee_usd numeric(10,2) not null default 25 check (application_fee_usd >= 0);

-- Horodatage de la demande de complément
create or replace function public.trg_stamp_application_status()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.status = 'COMPLEMENT_DEMANDE' and old.status is distinct from 'COMPLEMENT_DEMANDE' then
    new.complement_requested_at := now();
  end if;
  return new;
end $$;
drop trigger if exists trg_stamp_application_status on public.application_dossiers;
create trigger trg_stamp_application_status before update of status on public.application_dossiers
  for each row execute function public.trg_stamp_application_status();

-- Dossier reçu : alerte à l'école + accusé de réception au parent avec le lien de suivi
create or replace function public.trg_notify_application_received()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_school text;
  v_name text := new.applicant_first_name || ' ' || new.applicant_last_name;
  v_payload jsonb;
begin
  perform public.enqueue_for_school_staff(new.school_id, 'application_received',
    jsonb_build_object('application_id', new.id, 'applicant_name', v_name,
                       'target_class', new.target_class, 'target_section', new.target_section),
    'application_dossiers', new.id);

  select name into v_school from public.schools where id = new.school_id;
  v_payload := jsonb_build_object('application_id', new.id, 'applicant_name', v_name, 'school_name', v_school);
  if new.notify_email then
    perform public.enqueue_notification(new.school_id, 'application_submitted', 'email', new.parent_name, new.parent_email, null, v_payload, 'application_dossiers', new.id);
  end if;
  if new.notify_whatsapp then
    perform public.enqueue_notification(new.school_id, 'application_submitted', 'whatsapp', new.parent_name, null, new.parent_phone, v_payload, 'application_dossiers', new.id);
  end if;
  return new;
end $$;

-- Refus : le message au parent est celui rédigé pour lui, jamais les notes internes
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
                   'reason', new.parent_message);
    if new.notify_email then
      perform public.enqueue_notification(new.school_id, 'application_rejected', 'email', new.parent_name, new.parent_email, null, v_payload, 'application_dossiers', new.id);
    end if;
    if new.notify_whatsapp then
      perform public.enqueue_notification(new.school_id, 'application_rejected', 'whatsapp', new.parent_name, null, new.parent_phone, v_payload, 'application_dossiers', new.id);
    end if;
  end if;
  return new;
end $$;

-- Complément demandé -> parent ; complément reçu -> école
create or replace function public.trg_notify_application_complement_requested()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_school text;
  v_payload jsonb;
begin
  if new.status = 'COMPLEMENT_DEMANDE' and old.status is distinct from 'COMPLEMENT_DEMANDE' then
    select name into v_school from public.schools where id = new.school_id;
    v_payload := jsonb_build_object('application_id', new.id, 'school_name', v_school,
                   'applicant_name', new.applicant_first_name || ' ' || new.applicant_last_name,
                   'message', new.parent_message);
    if new.notify_email then
      perform public.enqueue_notification(new.school_id, 'application_complement_requested', 'email', new.parent_name, new.parent_email, null, v_payload, 'application_dossiers', new.id);
    end if;
    if new.notify_whatsapp then
      perform public.enqueue_notification(new.school_id, 'application_complement_requested', 'whatsapp', new.parent_name, null, new.parent_phone, v_payload, 'application_dossiers', new.id);
    end if;
  end if;
  return new;
end $$;
revoke all on function public.trg_notify_application_complement_requested() from public, anon, authenticated;
drop trigger if exists trg_notify_application_complement_requested on public.application_dossiers;
create trigger trg_notify_application_complement_requested after update of status on public.application_dossiers
  for each row execute function public.trg_notify_application_complement_requested();

create or replace function public.trg_notify_application_complement_received()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.complement_submitted_at is not null and new.complement_submitted_at is distinct from old.complement_submitted_at then
    perform public.enqueue_for_school_staff(new.school_id, 'application_complement_received',
      jsonb_build_object('application_id', new.id, 'applicant_name', new.applicant_first_name || ' ' || new.applicant_last_name),
      'application_dossiers', new.id);
  end if;
  return new;
end $$;
revoke all on function public.trg_notify_application_complement_received() from public, anon, authenticated;
drop trigger if exists trg_notify_application_complement_received on public.application_dossiers;
create trigger trg_notify_application_complement_received after update of complement_submitted_at on public.application_dossiers
  for each row execute function public.trg_notify_application_complement_received();

-- Dépôt du complément par le parent (sans compte) : pièces rattachées à son dossier uniquement
create or replace function public.submit_application_complement(p_id uuid, p_documents jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.application_dossiers%rowtype;
  v_doc jsonb;
  v_prefix text := 'storage://application-documents/' || p_id::text || '/';
begin
  if p_documents is null or jsonb_typeof(p_documents) <> 'array' or jsonb_array_length(p_documents) = 0 or jsonb_array_length(p_documents) > 10 then
    raise exception 'Ajoutez entre 1 et 10 documents';
  end if;
  for v_doc in select * from jsonb_array_elements(p_documents) loop
    if coalesce(v_doc->>'name', '') = '' or length(v_doc->>'name') > 200
       or left(coalesce(v_doc->>'url', ''), length(v_prefix)) <> v_prefix then
      raise exception 'Document invalide';
    end if;
  end loop;
  if p_note is not null and length(p_note) > 1000 then
    raise exception 'Message trop long';
  end if;

  update public.application_dossiers d
     set documents = d.documents || (select jsonb_agg(jsonb_build_object('name', e->>'name', 'url', e->>'url', 'status', 'EN_ATTENTE'))
                                       from jsonb_array_elements(p_documents) e),
         status = 'SOUMIS',
         complement_submitted_at = now(),
         complement_note = nullif(btrim(p_note), '')
   where d.id = p_id and d.status = 'COMPLEMENT_DEMANDE'
  returning * into v_row;
  if not found then
    raise exception 'Aucun complément n''est demandé pour ce dossier';
  end if;
  return jsonb_build_object('id', v_row.id, 'status', v_row.status);
end $$;
revoke all on function public.submit_application_complement(uuid, jsonb, text) from public;
grant execute on function public.submit_application_complement(uuid, jsonb, text) to anon, authenticated;

-- Suivi public : ajoute le message de l'école, le complément demandé, les frais et les pièces (noms seulement)
create or replace function public.get_application_status(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', d.id, 'school_id', d.school_id, 'school_name', s.name,
    'applicant_first_name', d.applicant_first_name, 'applicant_last_name', d.applicant_last_name,
    'target_class', d.target_class, 'target_section', d.target_section,
    'status', d.status, 'registration_fee_paid', d.registration_fee_paid,
    'payment_reference', d.payment_reference, 'payment_declared_at', d.payment_declared_at,
    'submission_date', d.submission_date,
    'parent_message', d.parent_message,
    'complement_requested_at', d.complement_requested_at,
    'complement_submitted_at', d.complement_submitted_at,
    'fee_usd', s.application_fee_usd,
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('name', e->>'name', 'status', e->>'status')), '[]'::jsonb)
                    from jsonb_array_elements(d.documents) e))
  from public.application_dossiers d
  join public.schools s on s.id = d.school_id
  where d.id = p_id;
$$;
