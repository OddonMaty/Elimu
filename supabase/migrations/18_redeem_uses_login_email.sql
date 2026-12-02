-- =====================================================================
-- 18_redeem_uses_login_email.sql
-- À l'activation d'une invitation, l'e-mail du profil est celui du compte de connexion (auth.users),
-- pas celui saisi à l'invitation : l'invitation peut ne pas avoir d'e-mail (parent sans adresse
-- renseignée au dépôt de la candidature) et la colonne users.email est obligatoire.
-- =====================================================================
create or replace function public.redeem_invitation(p_code character varying)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid;
  v_inv record;
  v_login_email text;
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then raise exception 'Not authenticated'; end if;

  select * into v_inv from public.account_invitations where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Code d''invitation invalide'; end if;
  if v_inv.used then raise exception 'Ce code d''invitation a déjà été utilisé'; end if;
  if exists (select 1 from public.users where id = v_user_id) then
    raise exception 'L''utilisateur appartient déjà à une école';
  end if;

  select email into v_login_email from auth.users where id = v_user_id;

  if v_inv.role = 'parent' then
    insert into public.users (id, school_id, name, email, phone, role, children_ids)
    values (v_user_id, v_inv.school_id, v_inv.intended_name, coalesce(v_login_email, v_inv.intended_email), v_inv.intended_phone,
            'parent', jsonb_build_array(v_inv.student_id));
  else
    insert into public.users (id, school_id, name, email, phone, role)
    values (v_user_id, v_inv.school_id, v_inv.intended_name, coalesce(v_login_email, v_inv.intended_email), v_inv.intended_phone, v_inv.role);
  end if;

  update public.account_invitations set used = true, used_at = now() where id = v_inv.id;
  return jsonb_build_object('role', v_inv.role, 'school_id', v_inv.school_id);
end $$;
