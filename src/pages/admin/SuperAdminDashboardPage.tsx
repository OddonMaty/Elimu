import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { schoolService, planService, SubscriptionPlanInfo } from '../../services/api';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import type { School } from '../../types';

export interface SuperAdminDashboardPageProps {}

// Tableau de bord de la plateforme : uniquement des données réelles.
// La vérification des écoles, la facturation des abonnements et la suspension ne sont pas encore disponibles.
export const SuperAdminDashboardPage: React.FC<SuperAdminDashboardPageProps> = () => {
  const [schools, setSchools] = useState<School[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlanInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [list, planList] = await Promise.all([schoolService.getSchools(), planService.getPlans()]);
        setSchools(list);
        setPlans(planList);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  if (loading) return <LoadingSpinner message="Chargement du réseau d'écoles..." />;

  const planOf = (sch: School) => plans.find(p => p.id === (sch as any).subscriptionPlanId);
  const declaredStudents = schools.reduce((sum, sch) => sum + Number(sch.studentCount || 0), 0);
  const potentialMonthly = schools.reduce((sum, sch) => sum + Number(planOf(sch)?.monthlyPriceUsd || 0), 0);
  const withoutPlan = schools.filter(sch => !planOf(sch)).length;

  return (
    <div className="space-y-6 pb-16">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary to-[#0d1e35] text-white p-6 shadow-xl">
        <div className="relative z-10">
          <p className="text-xs font-bold uppercase tracking-widest text-white/60">Super-administration — Plateforme Elimu</p>
          <h1 className="text-3xl font-black mt-1">Tableau de bord global</h1>
          <p className="text-sm text-white/70 mt-1">
            {schools.length} établissement{schools.length > 1 ? 's' : ''} inscrit{schools.length > 1 ? 's' : ''} sur la plateforme
          </p>
        </div>
        <div className="absolute right-6 top-4 opacity-10">
          <span className="material-symbols-outlined text-[150px]">analytics</span>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card noPadding className="p-4 text-center border-l-4 border-l-primary bg-surface-container-lowest">
          <span className="text-3xl font-black text-primary block">{schools.length}</span>
          <span className="text-[10px] uppercase font-bold text-on-surface-variant">Écoles inscrites</span>
        </Card>
        <Card noPadding className="p-4 text-center border-l-4 border-l-secondary-container bg-surface-container-lowest">
          <span className="text-3xl font-black text-primary block">{declaredStudents.toLocaleString()}</span>
          <span className="text-[10px] uppercase font-bold text-on-surface-variant">Élèves déclarés par les écoles</span>
        </Card>
        <Card noPadding className="p-4 text-center border-l-4 border-l-success bg-surface-container-lowest">
          <span className="text-3xl font-black text-success block">${potentialMonthly.toLocaleString()}</span>
          <span className="text-[10px] uppercase font-bold text-on-surface-variant">Valeur mensuelle des plans choisis</span>
        </Card>
        <Card noPadding className="p-4 text-center border-l-4 border-l-warning bg-surface-container-lowest">
          <span className="text-3xl font-black text-primary block">{withoutPlan}</span>
          <span className="text-[10px] uppercase font-bold text-on-surface-variant">Écoles sans plan</span>
        </Card>
      </div>

      <p className="text-[11px] text-on-surface-variant bg-surface-container p-3 rounded-lg">
        Les abonnements ne sont pas encore facturés par la plateforme : la valeur mensuelle ci-dessus est un potentiel
        calculé d’après le plan choisi par chaque école, pas un encaissement. La vérification des écoles et la
        suspension de comptes seront ajoutées prochainement.
      </p>

      <Card title="Écoles inscrites" subtitle="Données renseignées par les écoles lors de leur inscription">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-surface-container-low border-b border-outline-variant font-bold text-on-surface-variant">
                <th className="p-3">Établissement</th>
                <th className="p-3">Ville</th>
                <th className="p-3 text-center">Élèves déclarés</th>
                <th className="p-3 text-center">Plan choisi</th>
                <th className="p-3 text-center">Inscrite le</th>
                <th className="p-3 text-right">Fiche</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/60">
              {schools.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-on-surface-variant">Aucune école inscrite pour le moment.</td>
                </tr>
              )}
              {schools.map(sch => {
                const plan = planOf(sch);
                const created = (sch as any).createdAt ? String((sch as any).createdAt).slice(0, 10) : '—';
                return (
                  <tr key={sch.id} className="hover:bg-surface-container-low/40 transition-colors">
                    <td className="p-3">
                      <span className="font-bold text-primary block">{sch.name}</span>
                    </td>
                    <td className="p-3 text-on-surface-variant">{sch.city}, {sch.province}</td>
                    <td className="p-3 text-center font-bold text-on-surface">{sch.studentCount ?? '—'}</td>
                    <td className="p-3 text-center">
                      <Badge variant={plan ? 'primary' : 'neutral'} size="sm">{plan ? plan.name : 'Aucun'}</Badge>
                    </td>
                    <td className="p-3 text-center text-on-surface-variant font-mono">{created}</td>
                    <td className="p-3 text-right">
                      <Link to={`/schools/${sch.id}`}>
                        <Button variant="ghost" size="sm" icon="visibility">Voir</Button>
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
