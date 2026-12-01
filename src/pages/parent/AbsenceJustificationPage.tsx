import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Input } from '../../components/common/Input';
import { Select } from '../../components/common/Select';
import { useNotification } from '../../context/NotificationContext';
import { attendanceService } from '../../services/api';
import type { AttendanceRecord } from '../../types';
import { useSelectedChild } from '../../hooks/useSelectedChild';
import { ChildSwitcher, NoChildNotice } from '../../components/parent/ChildSwitcher';

export interface AbsenceJustificationPageProps {}

export const AbsenceJustificationPage: React.FC<AbsenceJustificationPageProps> = () => {
  const navigate = useNavigate();
  const { notify } = useNotification();

  const { selected, loading: childLoading } = useSelectedChild();
  const [absences, setAbsences] = useState<AttendanceRecord[]>([]);
  const [absenceId, setAbsenceId] = useState('');
  const [reason, setReason] = useState('Maladie (Certificat Médical)');
  const [details, setDetails] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Absences et retards de l'enfant qui n'ont pas encore de justification
  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    attendanceService.getStudentAttendance(selected.id).then(list => {
      if (cancelled) return;
      const open = list
        .filter(a => (a.status === 'ABSENT' || a.status === 'RETARD') && !a.justificationStatus)
        .sort((a, b) => b.date.localeCompare(a.date));
      setAbsences(open);
      setAbsenceId(open[0]?.id || '');
    });
    return () => {
      cancelled = true;
    };
  }, [selected?.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!absenceId || !details) {
      notify('error', 'Champs requis', 'Veuillez compléter tous les champs.');
      return;
    }

    setIsSubmitting(true);
    try {
      await attendanceService.submitJustification(absenceId, `${reason} : ${details}`);
      setIsSubmitting(false);
      notify('success', 'Justification enregistrée', 'Votre demande est enregistrée. Le secrétariat l’examinera et la validera ou la refusera. Pensez à lui remettre le justificatif (certificat, acte).');
      navigate('/parent/absences');
    } catch (err: any) {
      setIsSubmitting(false);
      notify('error', 'Envoi impossible', err?.message || 'La justification n’a pas pu être enregistrée.');
    }
  };

  if (childLoading) return null;
  if (!selected) return <NoChildNotice />;

  return (
    <div className="max-w-2xl mx-auto space-y-6 pb-16">
      <ChildSwitcher />
      <div>
        <h1 className="text-2xl font-black text-primary tracking-tight">
          Soumettre une Justification d'Absence
        </h1>
        <p className="text-xs text-on-surface-variant">
          Formulaire officiel de justification transmis au secrétariat scolaire pour archivage
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card title="Détails de l'Absence à Justifier">
          <div className="space-y-4">
            {absences.length === 0 ? (
              <p className="text-xs text-on-surface-variant bg-surface-container p-3 rounded-lg">
                Aucune absence ou aucun retard à justifier pour {selected.firstName}.
              </p>
            ) : (
              <Select
                label="Absence ou retard à justifier *"
                options={absences.map(a => ({ value: a.id, label: `${a.date} · ${a.status === 'RETARD' ? 'Retard' : 'Absence'}` }))}
                value={absenceId}
                onChange={e => setAbsenceId(e.target.value)}
              />
            )}

            <Select
              label="Motif de l'Absence *"
              options={[
                'Maladie (Certificat Médical)',
                'Décès dans la famille (Acte de décès)',
                'Convocation officielle ou judiciaire',
                'Raison familiale grave',
                'Cas de force majeure',
                'Autre motif'
              ]}
              value={reason}
              onChange={e => setReason(e.target.value)}
            />

            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant block mb-1">
                Explication Détaillée & Justificatif *
              </label>
              <textarea
                className="w-full h-28 p-3 bg-surface-container-lowest border border-outline-variant rounded-lg text-xs text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                placeholder="Décrivez les circonstances de l'absence. Mentionnez le document justificatif remis en main propre au secrétariat (certificat médical, acte de décès, etc.)..."
                value={details}
                onChange={e => setDetails(e.target.value)}
                required
              />
            </div>
          </div>
        </Card>

        <div className="flex justify-end gap-3">
          <Button variant="outline" type="button" onClick={() => navigate('/parent/absences')}>
            Annuler
          </Button>
          <Button variant="primary" size="lg" type="submit" isLoading={isSubmitting} icon="send" disabled={absences.length === 0}>
            Soumettre au Secrétariat
          </Button>
        </div>
      </form>
    </div>
  );
};
