-- =====================================================================
-- 15_invoice_payment_declaration.sql
--  a) le parent déclare un paiement Mobile Money sur une facture de son enfant ;
--     l'école vérifie puis valide (payInvoice, réservé au personnel)
--  b) coordonnées de réception des paiements de l'école : opérateur et nom du bénéficiaire
--     (affichés aux parents pour qu'ils vérifient le destinataire)
-- =====================================================================

alter table public.tuition_invoices
  add column if not exists payment_declared_at timestamptz,
  add column if not exists payment_declared_method varchar(50),
  add column if not exists payment_declared_reference text;

alter table public.schools
  add column if not exists payment_provider varchar(20),
  add column if not exists payment_account_name varchar(255);

create or replace function public.declare_invoice_payment(p_invoice_id uuid, p_method text, p_reference text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.tuition_invoices%rowtype;
begin
  if p_reference is null or length(btrim(p_reference)) < 4 or length(p_reference) > 100 then
    raise exception 'Référence de transaction invalide';
  end if;
  if p_method is null or length(btrim(p_method)) = 0 or length(p_method) > 50 then
    raise exception 'Moyen de paiement invalide';
  end if;

  update public.tuition_invoices
     set payment_declared_at = now(),
         payment_declared_method = btrim(p_method),
         payment_declared_reference = btrim(p_reference)
   where id = p_invoice_id
     and school_id = public.get_user_school_id()
     and student_id = any(public.my_children_ids())
     and status not in ('PAYE', 'ANNULE')
  returning * into v_row;

  if not found then
    raise exception 'Facture introuvable ou déjà réglée';
  end if;
  return jsonb_build_object('id', v_row.id, 'payment_declared_at', v_row.payment_declared_at);
end $$;
revoke all on function public.declare_invoice_payment(uuid, text, text) from public, anon;
grant execute on function public.declare_invoice_payment(uuid, text, text) to authenticated;
