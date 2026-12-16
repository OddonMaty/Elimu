import React, { useEffect, useState } from 'react';
import { classService, staffService, subjectService, ClassSubjectItem } from '../../services/api';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { Select } from '../../components/common/Select';
import { Input } from '../../components/common/Input';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { useNotification } from '../../context/NotificationContext';
import type { ClassSection, User } from '../../types';

export interface SubjectsConfigPageProps {}

// Matières courantes du programme congolais : proposées en un clic, modifiables ensuite
const SUGGESTIONS: { name: string; category: string }[] = [
  { name: 'Mathématiques', category: 'Sciences' },
  { name: 'Physique', category: 'Sciences' },
  { name: 'Chimie', category: 'Sciences' },
  { name: 'Biologie', category: 'Sciences' },
  { name: 'Français', category: 'Langues' },
  { name: 'Anglais', category: 'Langues' },
  { name: 'Histoire', category: 'Sciences humaines' },
  { name: 'Géographie', category: 'Sciences humaines' },
  { name: 'Éducation civique et morale', category: 'Sciences humaines' },
  { name: 'Informatique', category: 'Sciences' },
  { name: 'Éducation physique', category: 'Éducation' },
  { name: 'Religion', category: 'Éducation' }
];

export const SubjectsConfigPage: React.FC<SubjectsConfigPageProps> = () => {
  const { notify } = useNotification();
  const [classes, setClasses] = useState<ClassSection[]>([]);
  const [teachers, setTeachers] = useState<User[]>([]);
  const [classSubjects, setClassSubjects] = useState<ClassSubjectItem[]>([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState('Général');
  const [copyFrom, setCopyFrom] = useState('');

  const reload = async () => {
    const [cls, tea, cs] = await Promise.all([classService.getClasses(), staffService.getTeachers(), subjectService.getClassSubjects()]);
    setClasses(cls);
    setTeachers(tea);
    setClassSubjects(cs);
    setSelectedClassId(prev => prev || cls[0]?.id || '');
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        await reload();
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  if (loading) return <LoadingSpinner message="Chargement des matières..." />;

  const selectedClass = classes.find(c => c.id === selectedClassId);
  const rows = classSubjects
    .filter(cs => cs.classSectionId === selectedClassId)
    .sort((a, b) => a.subjectName.localeCompare(b.subjectName, 'fr'));
  const present = new Set(rows.map(r => r.subjectName.toLowerCase()));

  const addSubjects = async (items: { name: string; category: string }[]) => {
    if (!selectedClassId) return;
    const toAdd = items.filter(i => i.name.trim() && !present.has(i.name.trim().toLowerCase()));
    if (toAdd.length === 0) {
      notify('info', 'Déjà présentes', 'Ces matières sont déjà dans cette classe.');
      return;
    }
    setBusy(true);
    try {
      const subjects = await subjectService.ensureSubjects(toAdd);
      await subjectService.addClassSubjects(
        subjects.map(s => ({ classSectionId: selectedClassId, subjectId: s.id, maxPeriod: 20, maxExam: 40 }))
      );
      await reload();
      notify('success', 'Matières ajoutées', `${toAdd.length} matière(s) ajoutée(s) à ${selectedClass?.name}. Réglez les maxima et affectez les enseignants.`);
    } catch (err: any) {
      notify('error', 'Ajout impossible', err?.message || 'Veuillez réessayer.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    await addSubjects([{ name: customName, category: customCategory }]);
    setCustomName('');
  };

  const handleCopy = async () => {
    if (!copyFrom || !selectedClassId) return;
    const source = classSubjects.filter(cs => cs.classSectionId === copyFrom);
    if (source.length === 0) {
      notify('info', 'Rien à copier', 'La classe choisie n’a pas encore de matières.');
      return;
    }
    const toCopy = source.filter(s => !present.has(s.subjectName.toLowerCase()));
    if (toCopy.length === 0) {
      notify('info', 'Déjà présentes', 'Toutes ces matières sont déjà dans cette classe.');
      return;
    }
    setBusy(true);
    try {
      await subjectService.addClassSubjects(
        toCopy.map(s => ({ classSectionId: selectedClassId, subjectId: s.subjectId, maxPeriod: s.maxPeriod, maxExam: s.maxExam }))
      );
      await reload();
      notify('success', 'Matières copiées', `${toCopy.length} matière(s) copiée(s) avec leurs maxima (sans les enseignants).`);
    } catch (err: any) {
      notify('error', 'Copie impossible', err?.message || 'Veuillez réessayer.');
    } finally {
      setBusy(false);
    }
  };

  const updateRow = async (row: ClassSubjectItem, patch: { maxPeriod?: number; maxExam?: number; teacherId?: string | null }) => {
    try {
      await subjectService.updateClassSubject(row.id, patch);
      setClassSubjects(prev => prev.map(r => (r.id === row.id ? { ...r, ...patch } as ClassSubjectItem : r)));
    } catch (err: any) {
      notify('error', 'Modification impossible', err?.message || 'Veuillez réessayer.');
    }
  };

  const handleMax = (row: ClassSubjectItem, field: 'maxPeriod' | 'maxExam', value: string) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || n > 1000) {
      notify('error', 'Maximum invalide', 'Saisissez un nombre positif.');
      return;
    }
    if (n !== row[field]) updateRow(row, { [field]: n });
  };

  const handleRemove = async (row: ClassSubjectItem) => {
    if (!window.confirm(`Retirer « ${row.subjectName} » de ${row.className} ? Les notes déjà saisies pour cette matière restent dans les bulletins.`)) return;
    try {
      await subjectService.removeClassSubject(row.id);
      setClassSubjects(prev => prev.filter(r => r.id !== row.id));
    } catch (err: any) {
      notify('error', 'Suppression impossible', err?.message || 'Veuillez réessayer.');
    }
  };

  return (
    <div className="space-y-6 pb-16">
      <div>
        <h1 className="text-2xl font-black text-primary tracking-tight">Matières, maxima et enseignants</h1>
        <p className="text-xs text-on-surface-variant">
          Définissez, pour chaque classe, les matières, les maxima des périodes et des examens, et l'enseignant qui saisit les notes.
          Les enseignants ne peuvent saisir que les notes des matières qui leur sont affectées.
        </p>
      </div>

      {classes.length === 0 ? (
        <Card>
          <p className="text-sm text-on-surface-variant">Créez d'abord vos classes dans « Classes & Sections ».</p>
        </Card>
      ) : (
        <>
          <Card>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <Select
                label="Classe"
                options={classes.map(c => ({ value: c.id, label: `${c.name}${c.stream ? ` — ${c.stream}` : ''}` }))}
                value={selectedClassId}
                onChange={e => setSelectedClassId(e.target.value)}
              />
              <div className="flex gap-2 items-end">
                <div className="flex-1">
                  <Select
                    label="Copier les matières d'une autre classe"
                    options={[{ value: '', label: 'Choisir une classe…' }, ...classes.filter(c => c.id !== selectedClassId).map(c => ({ value: c.id, label: c.name }))]}
                    value={copyFrom}
                    onChange={e => setCopyFrom(e.target.value)}
                  />
                </div>
                <Button variant="outline" icon="content_copy" onClick={handleCopy} disabled={!copyFrom || busy}>Copier</Button>
              </div>
            </div>
          </Card>

          <Card title={`Matières de ${selectedClass?.name || ''}`} subtitle="Maxima : valeur d'une période (P) et d'un examen (EX). Les modifications s'enregistrent dès que vous quittez la case.">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-surface-container-low border-b border-outline-variant font-bold text-on-surface-variant">
                    <th className="p-3">Matière</th>
                    <th className="p-3 text-center">Max. période</th>
                    <th className="p-3 text-center">Max. examen</th>
                    <th className="p-3">Enseignant</th>
                    <th className="p-3 text-right">Retirer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/60">
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-on-surface-variant">
                        Aucune matière dans cette classe. Ajoutez-en ci-dessous.
                      </td>
                    </tr>
                  )}
                  {rows.map(row => (
                    <tr key={row.id}>
                      <td className="p-3">
                        <span className="font-bold text-primary block">{row.subjectName}</span>
                        <Badge variant="neutral" size="sm">{row.category}</Badge>
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="number"
                          min="1"
                          defaultValue={row.maxPeriod}
                          onBlur={e => handleMax(row, 'maxPeriod', e.target.value)}
                          className="w-20 p-2 text-center border border-outline-variant rounded-md bg-surface"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="number"
                          min="1"
                          defaultValue={row.maxExam}
                          onBlur={e => handleMax(row, 'maxExam', e.target.value)}
                          className="w-20 p-2 text-center border border-outline-variant rounded-md bg-surface"
                        />
                      </td>
                      <td className="p-3 min-w-[200px]">
                        <select
                          value={row.teacherId || ''}
                          onChange={e => updateRow(row, { teacherId: e.target.value || null })}
                          className="w-full p-2 border border-outline-variant rounded-md bg-surface"
                        >
                          <option value="">— Non affecté —</option>
                          {teachers.map(t => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3 text-right">
                        <Button variant="ghost" size="sm" icon="delete" onClick={() => handleRemove(row)}>
                          Retirer
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {teachers.length === 0 && (
              <p className="text-[11px] text-warning mt-3">
                Aucun enseignant n'a encore de compte : invitez-les depuis « Gestion d'équipe » pour pouvoir les affecter.
              </p>
            )}
          </Card>

          <Card title="Ajouter des matières" subtitle="Un clic ajoute la matière avec les maxima habituels (20 par période, 40 par examen)">
            <div className="flex flex-wrap gap-2 mb-4">
              {SUGGESTIONS.filter(s => !present.has(s.name.toLowerCase())).map(s => (
                <button
                  key={s.name}
                  type="button"
                  disabled={busy}
                  onClick={() => addSubjects([s])}
                  className="px-3 py-1.5 rounded-full border border-outline-variant bg-surface text-xs font-semibold hover:bg-surface-container-low disabled:opacity-50"
                >
                  + {s.name}
                </button>
              ))}
              {SUGGESTIONS.every(s => present.has(s.name.toLowerCase())) && (
                <span className="text-xs text-on-surface-variant">Toutes les matières courantes sont déjà ajoutées.</span>
              )}
            </div>
            <form onSubmit={handleAddCustom} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <Input label="Autre matière" placeholder="Ex. : Dessin, Latin…" value={customName} onChange={e => setCustomName(e.target.value)} required />
              <Select
                label="Catégorie"
                options={['Sciences', 'Langues', 'Sciences humaines', 'Éducation', 'Général']}
                value={customCategory}
                onChange={e => setCustomCategory(e.target.value)}
              />
              <Button type="submit" variant="primary" icon="add" disabled={busy || customName.trim().length === 0}>Ajouter</Button>
            </form>
          </Card>
        </>
      )}
    </div>
  );
};
