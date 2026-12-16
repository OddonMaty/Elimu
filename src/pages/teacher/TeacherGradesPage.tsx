import React, { useEffect, useMemo, useState } from 'react';
import { subjectService, studentService, gradeEntryService, GRADE_SLOTS, ClassSubjectItem } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useNotification } from '../../context/NotificationContext';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { Select } from '../../components/common/Select';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import type { Student } from '../../types';

export interface TeacherGradesPageProps {}

const MANAGER_ROLES = ['direction', 'proviseur', 'secretariat'];

// Saisie réelle des notes : l'enseignant ne voit que les matières qui lui sont affectées
// (la direction, le préfet et le secrétariat peuvent saisir pour toutes). La base contrôle les droits et les maxima.
export const TeacherGradesPage: React.FC<TeacherGradesPageProps> = () => {
  const { currentUser } = useAuth();
  const { notify } = useNotification();

  const [loading, setLoading] = useState(true);
  const [classSubjects, setClassSubjects] = useState<ClassSubjectItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [slot, setSlot] = useState('p1');
  const [students, setStudents] = useState<Student[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [loadingGrades, setLoadingGrades] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const isManager = !!currentUser && MANAGER_ROLES.includes(currentUser.role);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const all = await subjectService.getClassSubjects();
        const mine = isManager ? all : all.filter(cs => cs.teacherId === currentUser?.id);
        mine.sort((a, b) => a.className.localeCompare(b.className, 'fr') || a.subjectName.localeCompare(b.subjectName, 'fr'));
        setClassSubjects(mine);
        setSelectedId(prev => prev || mine[0]?.id || '');
      } finally {
        setLoading(false);
      }
    };
    if (currentUser) load();
  }, [currentUser?.id]);

  const selected = classSubjects.find(cs => cs.id === selectedId);
  const slotInfo = GRADE_SLOTS.find(s => s.id === slot) || GRADE_SLOTS[0];
  const max = selected ? (slotInfo.isExam ? selected.maxExam : selected.maxPeriod) : 0;

  // Élèves de la classe et notes déjà saisies pour l'évaluation choisie
  useEffect(() => {
    if (!selected) {
      setStudents([]);
      setValues({});
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLoadingGrades(true);
      try {
        const [list, grades] = await Promise.all([
          studentService.getStudents(selected.className),
          gradeEntryService.getGrades(selected.id, slot)
        ]);
        if (cancelled) return;
        const inClass = list
          .filter(s => s.className === selected.className)
          .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr'));
        setStudents(inClass);
        const next: Record<string, string> = {};
        inClass.forEach(s => {
          const g = grades[s.id];
          next[s.id] = g === null || g === undefined ? '' : String(g);
        });
        setValues(next);
        setDirty(false);
      } finally {
        if (!cancelled) setLoadingGrades(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [selected?.id, slot]);

  const stats = useMemo(() => {
    const nums = Object.values(values).filter(v => v !== '').map(Number).filter(n => Number.isFinite(n));
    if (nums.length === 0 || !max) return null;
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    return {
      entered: nums.length,
      average: Math.round(avg * 100) / 100,
      percent: Math.round((avg / max) * 1000) / 10,
      failing: nums.filter(n => n < max / 2).length
    };
  }, [values, max]);

  const handleChange = (studentId: string, raw: string) => {
    setValues(prev => ({ ...prev, [studentId]: raw.replace(',', '.') }));
    setDirty(true);
  };

  const handleSave = async () => {
    if (!selected) return;
    const rows: { studentId: string; score: number | null }[] = [];
    for (const s of students) {
      const raw = (values[s.id] ?? '').trim();
      if (raw === '') {
        rows.push({ studentId: s.id, score: null });
        continue;
      }
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > max) {
        notify('error', 'Note invalide', `${s.lastName} ${s.firstName} : la note doit être comprise entre 0 et ${max}.`);
        return;
      }
      rows.push({ studentId: s.id, score: n });
    }
    setSaving(true);
    try {
      const count = await gradeEntryService.saveGrades(selected.id, slot, rows);
      setDirty(false);
      notify('success', 'Notes enregistrées', `${count} élève(s) · ${selected.subjectName} · ${slotInfo.label}. Les bulletins et les rangs sont recalculés.`);
    } catch (err: any) {
      notify('error', 'Enregistrement impossible', err?.message || 'Veuillez réessayer.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingSpinner message="Chargement de vos matières..." />;

  if (classSubjects.length === 0) {
    return (
      <div className="space-y-4 pb-16">
        <h1 className="text-2xl font-black text-primary tracking-tight">Saisie des notes</h1>
        <Card>
          <div className="text-center space-y-2 py-6">
            <span className="material-symbols-outlined text-4xl text-on-surface-variant">menu_book</span>
            <p className="font-bold text-primary">Aucune matière ne vous est affectée</p>
            <p className="text-xs text-on-surface-variant max-w-md mx-auto">
              La direction ou le préfet des études doit vous affecter à une matière et une classe (menu « Matières & Enseignants »)
              avant que vous puissiez saisir des notes.
            </p>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-16">
      <div>
        <h1 className="text-2xl font-black text-primary tracking-tight">Saisie des notes</h1>
        <p className="text-xs text-on-surface-variant">
          Les notes saisies alimentent directement les bulletins : totaux, pourcentages et rangs sont recalculés à chaque enregistrement.
        </p>
      </div>

      <Card>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select
            label="Classe et matière"
            options={classSubjects.map(cs => ({ value: cs.id, label: `${cs.className} — ${cs.subjectName}` }))}
            value={selectedId}
            onChange={e => {
              if (dirty && !window.confirm('Des notes ne sont pas enregistrées. Changer de matière sans enregistrer ?')) return;
              setSelectedId(e.target.value);
            }}
          />
          <Select
            label="Évaluation"
            options={GRADE_SLOTS.map(s => ({ value: s.id, label: s.label }))}
            value={slot}
            onChange={e => {
              if (dirty && !window.confirm('Des notes ne sont pas enregistrées. Changer d\u2019évaluation sans enregistrer ?')) return;
              setSlot(e.target.value);
            }}
          />
        </div>
        {selected && (
          <div className="flex flex-wrap items-center gap-2 mt-3 text-xs">
            <Badge variant="info" size="sm">Note sur {max}</Badge>
            <Badge variant="neutral" size="sm">{slotInfo.isExam ? 'Examen' : 'Période'}</Badge>
            {stats && (
              <span className="text-on-surface-variant">
                {stats.entered} note(s) · moyenne {stats.average}/{max} ({stats.percent} %) · {stats.failing} sous la moitié
              </span>
            )}
          </div>
        )}
      </Card>

      <Card title={selected ? `${selected.className} — ${selected.subjectName}` : ''} subtitle={`${slotInfo.label} · laissez la case vide si l'élève n'a pas été évalué`}>
        {loadingGrades ? (
          <LoadingSpinner message="Chargement des élèves..." />
        ) : students.length === 0 ? (
          <p className="text-sm text-on-surface-variant py-4">Aucun élève n'est inscrit dans cette classe.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-surface-container-low border-b border-outline-variant font-bold text-on-surface-variant">
                  <th className="p-3 w-10">#</th>
                  <th className="p-3">Élève</th>
                  <th className="p-3">Matricule</th>
                  <th className="p-3 text-center">Note /{max}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/60">
                {students.map((s, index) => {
                  const raw = values[s.id] ?? '';
                  const n = Number(raw);
                  const invalid = raw !== '' && (!Number.isFinite(n) || n < 0 || n > max);
                  return (
                    <tr key={s.id}>
                      <td className="p-3 text-on-surface-variant">{index + 1}</td>
                      <td className="p-3 font-bold text-primary">{s.lastName} {s.middleName ? `${s.middleName} ` : ''}{s.firstName}</td>
                      <td className="p-3 font-mono text-on-surface-variant">{s.matricule}</td>
                      <td className="p-3 text-center">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={raw}
                          onChange={e => handleChange(s.id, e.target.value)}
                          className={`w-20 p-2 text-center border rounded-md bg-surface ${invalid ? 'border-error text-error' : 'border-outline-variant'}`}
                          aria-label={`Note de ${s.lastName} ${s.firstName}`}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex justify-end mt-4">
          <Button variant="primary" icon="save" onClick={handleSave} isLoading={saving} disabled={students.length === 0 || !dirty}>
            Enregistrer les notes
          </Button>
        </div>
      </Card>
    </div>
  );
};
