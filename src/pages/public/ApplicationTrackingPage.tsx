import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { applicationService } from '../../services/api';
import { supabase } from '../../lib/supabaseClient';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { Input } from '../../components/common/Input';
import { Alert } from '../../components/common/Alert';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { useNotification } from '../../context/NotificationContext';

export interface ApplicationTrackingPageProps {}

type Status = Awaited<ReturnType<typeof applicationService.getPublicStatus>>;

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 5;
const ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type StepState = 'done' | 'current' | 'action' | 'todo' | 'refused';

const Step: React.FC<{ state: StepState; title: string; children?: React.ReactNode }> = ({ state, title, children }) => {
  const icon = state === 'done' ? 'check_circle' : state === 'refused' ? 'cancel' : state === 'action' ? 'priority_high' : state === 'current' ? 'hourglass_top' : 'radio_button_unchecked';
  const color = state === 'done' ? 'text-success' : state === 'refused' ? 'text-error' : state === 'action' ? 'text-secondary' : state === 'current' ? 'text-primary' : 'text-on-surface-variant';
  return (
    <div className="flex gap-3">
      <span className={`material-symbols-outlined text-2xl ${color}`}>{icon}</span>
      <div className="flex-1 pb-4">
        <p className={`text-sm font-bold ${state === 'todo' ? 'text-on-surface-variant' : 'text-primary'}`}>{title}</p>
        {children && <div className="text-xs text-on-surface-variant mt-1 space-y-2">{children}</div>}
      </div>
    </div>
  );
};

export const ApplicationTrackingPage: React.FC<ApplicationTrackingPageProps> = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const dossierParam = searchParams.get('dossier') || '';
  const { notify } = useNotification();

  const [input, setInput] = useState(dossierParam);
  const [status, setStatus] = useState<Status>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  const load = async (id: string) => {
    setLoading(true);
    setSearched(true);
    try {
      setStatus(await applicationService.getPublicStatus(id));
    } catch (err) {
      console.error('Suivi de candidature indisponible :', err);
      setStatus(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (UUID_PATTERN.test(dossierParam)) load(dossierParam);
  }, [dossierParam]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const id = input.trim();
    if (!UUID_PATTERN.test(id)) {
      notify('error', 'Numéro invalide', 'Le numéro de dossier a 36 caractères (lettres, chiffres et tirets). Copiez-le depuis votre e-mail ou votre confirmation.');
      return;
    }
    setSearchParams({ dossier: id });
    load(id);
  };

  const handleFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.target.files || []);
    if (chosen.length > MAX_FILES) {
      notify('error', 'Trop de fichiers', `Ajoutez au maximum ${MAX_FILES} fichiers à la fois.`);
      return;
    }
    for (const f of chosen) {
      if (!ALLOWED_TYPES.includes(f.type)) {
        notify('error', 'Format non accepté', `« ${f.name} » : utilisez un PDF ou une image JPG, PNG ou WebP.`);
        return;
      }
      if (f.size > MAX_FILE_BYTES) {
        notify('error', 'Fichier trop lourd', `« ${f.name} » dépasse 8 Mo.`);
        return;
      }
    }
    setFiles(chosen);
  };

  const handleSendComplement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!status || files.length === 0) {
      notify('error', 'Documents manquants', 'Choisissez au moins un fichier à envoyer.');
      return;
    }
    setSending(true);
    try {
      const id = (status as any).id as string;
      const docs: { name: string; url: string }[] = [];
      if (supabase) {
        const sanitize = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, '_');
        for (const file of files) {
          const path = `${id}/complement_${Date.now()}_${sanitize(file.name)}`;
          const { error } = await supabase.storage.from('application-documents').upload(path, file, { cacheControl: '3600', upsert: false });
          if (error) throw new Error(`Téléversement de « ${file.name} » impossible : ${error.message}`);
          docs.push({ name: file.name, url: `storage://application-documents/${path}` });
        }
      } else {
        files.forEach(f => docs.push({ name: f.name, url: `mock://storage/application-documents/${f.name}` }));
      }
      await applicationService.submitComplement(id, docs, note.trim());
      setFiles([]);
      setNote('');
      await load(id);
      notify('success', 'Documents envoyés', 'L’école a été prévenue et va reprendre l’examen de votre dossier.');
    } catch (err: any) {
      notify('error', 'Envoi impossible', err?.message || 'Veuillez réessayer dans un instant.');
    } finally {
      setSending(false);
    }
  };

  const s: any = status;
  const decision: 'APPROUVE' | 'REJETE' | null = s?.status === 'APPROUVE' || s?.status === 'REJETE' ? s.status : null;
  const feeRequired = s ? Number(s.feeUsd ?? 25) > 0 : false;
  const feeState: StepState = !s ? 'todo' : s.registrationFeePaid ? 'done' : s.paymentDeclaredAt ? 'current' : 'action';

  return (
    <div className="max-w-2xl mx-auto py-10 px-4 sm:px-6 pb-20 space-y-6">
      <div className="text-center space-y-2">
        <Badge variant="info" size="sm" icon="travel_explore">Suivi de candidature</Badge>
        <h1 className="text-2xl sm:text-3xl font-black text-primary tracking-tight">Où en est ma candidature ?</h1>
        <p className="text-xs text-on-surface-variant">
          Saisissez le numéro de dossier remis lors du dépôt (il figure aussi dans le message de confirmation).
        </p>
      </div>

      <Card>
        <form onSubmit={handleSearch} className="space-y-3">
          <Input
            label="Numéro de dossier"
            placeholder="Ex. : 3f2c1a7e-0b4d-4c9a-8e21-5d6f7a8b9c0d"
            icon="confirmation_number"
            value={input}
            onChange={e => setInput(e.target.value)}
            required
          />
          <Button type="submit" variant="primary" fullWidth icon="search" disabled={loading}>
            Voir l'avancement
          </Button>
        </form>
      </Card>

      {loading && <LoadingSpinner message="Recherche du dossier..." />}

      {!loading && searched && !s && (
        <Alert type="error" title="Dossier introuvable">
          Aucun dossier ne correspond à ce numéro. Vérifiez qu'il est complet, ou contactez l'école.
        </Alert>
      )}

      {!loading && s && (
        <>
          <Card>
            <div className="space-y-1 mb-4">
              <p className="text-xs text-on-surface-variant">Candidature de</p>
              <h2 className="text-xl font-black text-primary">{s.applicantFirstName} {s.applicantLastName}</h2>
              <p className="text-xs text-on-surface-variant">
                {s.schoolName} · {s.targetClass} {s.targetSection}
              </p>
            </div>

            <Step state="done" title="Candidature déposée">
              <span>Reçue le {s.submissionDate}.</span>
            </Step>

            {feeRequired && (
              <Step state={feeState} title="Frais de dossier">
                {s.registrationFeePaid && <span>Paiement confirmé par l'école.</span>}
                {!s.registrationFeePaid && s.paymentDeclaredAt && (
                  <span>Paiement déclaré (réf. {s.paymentReference}). L'école vérifie la réception du versement.</span>
                )}
                {!s.registrationFeePaid && !s.paymentDeclaredAt && (
                  <>
                    <span>{s.feeUsd} USD à régler par Mobile Money pour que l'école examine le dossier.</span>
                    <Link to={`/register/payment?appId=${s.id}`}>
                      <Button variant="accent" size="sm" icon="payments">Payer les frais de dossier</Button>
                    </Link>
                  </>
                )}
              </Step>
            )}

            <Step
              state={s.status === 'COMPLEMENT_DEMANDE' ? 'action' : decision ? 'done' : 'current'}
              title="Examen du dossier par l'école"
            >
              {s.status === 'COMPLEMENT_DEMANDE' && <span>L'école a besoin d'un complément (voir ci-dessous).</span>}
              {(s.status === 'SOUMIS' || s.status === 'EN_EXAMEN') && <span>Votre dossier est en cours d'examen. Vous serez prévenu(e) de la décision.</span>}
            </Step>

            <Step state={decision === 'APPROUVE' ? 'done' : decision === 'REJETE' ? 'refused' : 'todo'} title="Décision de l'école">
              {decision === 'APPROUVE' && (
                <>
                  <span><strong className="text-success">Candidature acceptée.</strong> L'école vous remet un code d'activation (par e-mail, WhatsApp ou au secrétariat) pour créer votre espace parent.</span>
                  <Link to="/activer"><Button variant="primary" size="sm" icon="how_to_reg">Activer mon espace parent</Button></Link>
                </>
              )}
              {decision === 'REJETE' && (
                <>
                  <span><strong className="text-error">Candidature non retenue.</strong></span>
                  {s.parentMessage && <span>Message de l'école : {s.parentMessage}</span>}
                  <Link to="/schools"><Button variant="outline" size="sm" icon="school">Trouver une autre école</Button></Link>
                </>
              )}
            </Step>
          </Card>

          {s.status === 'COMPLEMENT_DEMANDE' && (
            <Card title="Documents complémentaires demandés" subtitle="Envoyez les pièces demandées pour que l'école reprenne l'examen">
              {s.parentMessage && (
                <Alert type="warning" title="Message de l'école">{s.parentMessage}</Alert>
              )}
              <form onSubmit={handleSendComplement} className="space-y-4 mt-4">
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-on-surface-variant block mb-1">
                    Fichiers à envoyer (PDF, JPG, PNG ou WebP, 8 Mo maximum chacun)
                  </label>
                  <input
                    type="file"
                    multiple
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    onChange={handleFiles}
                    className="block w-full text-xs"
                  />
                  {files.length > 0 && <p className="text-[11px] text-on-surface-variant mt-1">{files.length} fichier(s) sélectionné(s)</p>}
                </div>
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-on-surface-variant block mb-1">Message pour l'école (facultatif)</label>
                  <textarea
                    className="w-full h-20 p-3 bg-surface-container-lowest border border-outline-variant rounded-lg text-xs"
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    maxLength={1000}
                  />
                </div>
                <Button type="submit" variant="primary" fullWidth icon="upload" isLoading={sending} disabled={files.length === 0}>
                  Envoyer les documents
                </Button>
              </form>
            </Card>
          )}

          {Array.isArray(s.documents) && s.documents.length > 0 && (
            <Card title="Pièces déposées" subtitle="Seuls les noms des fichiers sont affichés">
              <ul className="space-y-1 text-xs">
                {s.documents.map((d: any, i: number) => (
                  <li key={i} className="flex items-center justify-between gap-2">
                    <span className="truncate">{d.name}</span>
                    <Badge variant={d.status === 'VALIDE' ? 'success' : 'warning'} size="sm">{d.status === 'VALIDE' ? 'Validée' : 'En attente'}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
};
