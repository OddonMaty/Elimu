// process-outbox : envoie les messages en attente dans notifications_outbox.
//
// Appel : toutes les minutes par une tâche planifiée (pg_cron + pg_net) avec la clé « service_role ».
// Sécurité : la passerelle Supabase vérifie la signature du jeton (verify_jwt) ; la fonction exige en plus
// que le rôle du jeton soit « service_role » (un jeton « anon » ou « authenticated » est refusé).
//
// Secrets à définir (Supabase → Edge Functions → Secrets) :
//   RESEND_API_KEY  clé Resend
//   EMAIL_FROM      expéditeur d'un domaine vérifié, ex. « Elimu <no-reply@votre-domaine> »
//   APP_URL         adresse publique de l'application, ex. https://elimu.example (sans « / » final)
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournis automatiquement.
//
// Canaux : e-mail envoyé via Resend. WhatsApp et SMS sont marqués « skipped » tant qu'aucun
// prestataire n'est branché (le message n'est pas perdu : il reste consultable dans la file).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY');
const EMAIL_FROM = Deno.env.get('EMAIL_FROM') || 'Elimu <onboarding@resend.dev>';
const APP_URL = (Deno.env.get('APP_URL') || '').replace(/\/$/, '');
const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 20;

type OutboxRow = {
  id: string;
  event_type: string;
  channel: 'email' | 'whatsapp' | 'sms';
  recipient_name: string | null;
  recipient_email: string | null;
  recipient_phone: string | null;
  payload: Record<string, any>;
  attempts: number;
};

const esc = (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));

function callerRole(req: Request): string | null {
  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.role ?? null;
  } catch {
    return null;
  }
}

const link = (path: string) => (APP_URL ? `${APP_URL}${path}` : '');

// Gabarits des messages : { objet, paragraphes, lien optionnel }
function render(row: OutboxRow): { subject: string; lines: string[]; cta?: { label: string; url: string } } | null {
  const p = row.payload || {};
  switch (row.event_type) {
    case 'application_received':
      return {
        subject: `Nouvelle candidature : ${p.applicant_name}`,
        lines: [`Une candidature vient d'être déposée pour ${p.target_class || 'une classe'} ${p.target_section || ''}.`, 'Elle attend votre examen.'],
        cta: { label: 'Ouvrir la candidature', url: link(`/direction/applications/${p.application_id}`) }
      };
    case 'application_submitted':
      return {
        subject: `Candidature reçue : ${p.applicant_name}`,
        lines: [`Bonjour ${row.recipient_name || ''},`, `${p.school_name} a bien reçu la candidature de ${p.applicant_name}.`, `Votre numéro de dossier : ${p.application_id}`, 'Conservez ce numéro : il vous permet de suivre l\'avancement de votre dossier et de déposer des documents si l\'école en demande.'],
        cta: { label: 'Suivre ma candidature', url: link(`/suivi?dossier=${encodeURIComponent(p.application_id)}`) }
      };
    case 'application_complement_requested':
      return {
        subject: `Documents complémentaires demandés : ${p.applicant_name}`,
        lines: [`Bonjour ${row.recipient_name || ''},`, `${p.school_name} a besoin d'un complément pour la candidature de ${p.applicant_name}.`, p.message ? `Message de l'école : ${p.message}` : '', 'Déposez les documents demandés depuis la page de suivi de votre dossier.'].filter(Boolean),
        cta: { label: 'Déposer les documents', url: link(`/suivi?dossier=${encodeURIComponent(p.application_id)}`) }
      };
    case 'application_complement_received':
      return {
        subject: `Complément reçu : ${p.applicant_name}`,
        lines: [`Le parent de ${p.applicant_name} a déposé les documents demandés.`, 'Le dossier est de nouveau à examiner.'],
        cta: { label: 'Ouvrir la candidature', url: link(`/direction/applications/${p.application_id}`) }
      };
    case 'application_payment_declared':
      return {
        subject: `Frais de dossier déclarés : ${p.applicant_name}`,
        lines: [`Le parent de ${p.applicant_name} a déclaré avoir payé les frais de dossier.`, `Référence indiquée : ${p.reference}.`, 'Vérifiez la réception du versement puis confirmez l\'encaissement.'],
        cta: { label: 'Ouvrir la candidature', url: link(`/direction/applications/${p.application_id}`) }
      };
    case 'invoice_payment_declared':
      return {
        subject: `Paiement à valider : facture ${p.invoice_number}`,
        lines: [`Un paiement a été déclaré pour ${p.student_name} (${p.amount_usd} USD) via ${p.method}.`, `Référence indiquée : ${p.reference}.`, 'Vérifiez la réception du versement puis validez le paiement.'],
        cta: { label: 'Ouvrir le suivi du minerval', url: link('/finance/tuition') }
      };
    case 'application_rejected':
      return {
        subject: `Candidature de ${p.applicant_name} : réponse de ${p.school_name}`,
        lines: [`Bonjour ${row.recipient_name || ''},`, `${p.school_name} n'a pas pu retenir la candidature de ${p.applicant_name}.`, p.reason ? `Motif communiqué par l'école : ${p.reason}` : '', 'Vous pouvez contacter l\'école pour plus d\'informations ou déposer une candidature dans une autre école sur Elimu.'].filter(Boolean),
        cta: { label: 'Trouver une autre école', url: link('/schools') }
      };
    case 'parent_invited':
      return {
        subject: `Candidature approuvée : ${p.student_name} est accepté(e) à ${p.school_name}`,
        lines: [`Bonjour ${row.recipient_name || ''},`, `Bonne nouvelle : ${p.student_name} est admis(e) à ${p.school_name}.`, `Pour suivre sa scolarité (notes, absences, factures, devoirs), créez votre espace parent avec ce code d'activation : ${p.code}`],
        cta: { label: 'Créer mon espace parent', url: link(`/activer?code=${encodeURIComponent(p.code)}`) }
      };
    case 'parent_child_linked':
      return {
        subject: `${p.student_name} a été ajouté(e) à votre espace parent`,
        lines: [`Bonjour ${row.recipient_name || ''},`, `${p.school_name} a rattaché ${p.student_name} à votre espace parent.`, 'Connectez-vous pour suivre sa scolarité.'],
        cta: { label: 'Ouvrir mon espace', url: link('/login') }
      };
    default:
      return null;
  }
}

function toHtml(m: NonNullable<ReturnType<typeof render>>): string {
  const paragraphs = m.lines.map(l => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('');
  const button = m.cta && m.cta.url
    ? `<p style="margin:20px 0"><a href="${esc(m.cta.url)}" style="background:#0d1e35;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${esc(m.cta.label)}</a></p><p style="color:#666;font-size:12px">Si le bouton ne fonctionne pas, copiez ce lien : ${esc(m.cta.url)}</p>`
    : '';
  return `<div style="font-family:Arial,sans-serif;font-size:15px;color:#222;max-width:560px">${paragraphs}${button}<hr style="border:none;border-top:1px solid #ddd;margin:24px 0"><p style="color:#888;font-size:12px">Message automatique envoyé par Elimu School Manager.</p></div>`;
}

async function sendEmail(row: OutboxRow): Promise<void> {
  if (!RESEND_API_KEY) throw new Error('RESEND_API_KEY non défini');
  const msg = render(row);
  if (!msg) throw new Error(`Gabarit inconnu : ${row.event_type}`);
  const text = [...msg.lines, msg.cta?.url ? `${msg.cta.label} : ${msg.cta.url}` : ''].filter(Boolean).join('\n\n');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: EMAIL_FROM, to: [row.recipient_email], subject: msg.subject, html: toHtml(msg), text })
  });
  if (!response.ok) throw new Error(`Resend ${response.status} : ${(await response.text()).slice(0, 300)}`);
}

Deno.serve(async req => {
  if (callerRole(req) !== 'service_role') {
    return new Response(JSON.stringify({ error: 'Accès réservé au service' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data, error } = await admin.rpc('claim_notifications', { p_limit: BATCH_SIZE });
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }

  const summary = { claimed: 0, sent: 0, skipped: 0, retry: 0, failed: 0 };
  for (const row of (data ?? []) as OutboxRow[]) {
    summary.claimed++;
    if (row.channel !== 'email') {
      await admin.from('notifications_outbox').update({ status: 'skipped', last_error: `Canal ${row.channel} non configuré` }).eq('id', row.id);
      summary.skipped++;
      continue;
    }
    try {
      await sendEmail(row);
      await admin.from('notifications_outbox').update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null }).eq('id', row.id);
      summary.sent++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (row.attempts >= MAX_ATTEMPTS) {
        await admin.from('notifications_outbox').update({ status: 'failed', last_error: message }).eq('id', row.id);
        summary.failed++;
      } else {
        const retryAt = new Date(Date.now() + row.attempts * row.attempts * 60_000).toISOString();
        await admin.from('notifications_outbox').update({ status: 'pending', scheduled_at: retryAt, last_error: message }).eq('id', row.id);
        summary.retry++;
      }
    }
  }
  return new Response(JSON.stringify(summary), { headers: { 'Content-Type': 'application/json' } });
});
