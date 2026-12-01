import React, { useState } from 'react';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { useNotification } from '../../context/NotificationContext';

import { supabase } from '../../lib/supabaseClient';
import { schoolService } from '../../services/api';

export interface SaaSPlanSubscriptionPageProps {}

interface Plan {
  id: string;
  name: string;
  price: number;
  currency: string;
  description: string;
  features: string[];
  highlight: boolean;
}

export const SaaSPlanSubscriptionPage: React.FC<SaaSPlanSubscriptionPageProps> = () => {
  const [currentPlan, setCurrentPlan] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const { notify } = useNotification();

  React.useEffect(() => {
    const fetchPlans = async () => {
      if (supabase) {
        const { data, error } = await supabase.from('subscription_plans').select('*').order('monthly_price_usd', { ascending: true });
        if (!error && data) {
          setPlans(data.map(p => ({
            id: p.id,
            name: p.name,
            price: p.monthly_price_usd,
            currency: 'USD/mois',
            description: p.tagline,
            features: p.features || [],
            highlight: p.highlight
          })));
        }
      }
      try {
        const school = await schoolService.getMySchool();
        setCurrentPlan((school as any)?.subscriptionPlanId || '');
      } catch (err) {
        console.error('Plan actuel indisponible :', err);
      }
      setIsLoading(false);
    };
    fetchPlans();
  }, []);


  // Enregistre le plan choisi par l'école. La facturation n'est pas encore activée : aucun débit n'a lieu.
  const handleUpgrade = async (planId: string) => {
    const plan = plans.find(p => p.id === planId);
    setIsSaving(true);
    try {
      await schoolService.updateMySchool({ subscriptionPlanId: planId } as any);
      setCurrentPlan(planId);
      notify('success', 'Plan enregistré', `Votre établissement a choisi le ${plan?.name}. La facturation n’est pas encore activée : vous n’êtes pas débité.`);
    } catch (err: any) {
      notify('error', 'Changement impossible', err?.message || 'Le plan n’a pas pu être enregistré.');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return <div>Chargement des plans...</div>;
  }

  return (
    <div className="space-y-6 pb-16">
      <div>
        <h1 className="text-2xl font-black text-primary tracking-tight">
          Plans & Abonnements SaaS Elimu
        </h1>
        <p className="text-xs text-on-surface-variant">
          Choisissez le plan qui correspond aux besoins de votre établissement scolaire
        </p>
      </div>

      {/* Current Plan Alert */}
      <div className="flex items-center gap-3 p-4 rounded-xl bg-primary/10 border border-primary/30">
        <span className="material-symbols-outlined text-primary text-2xl">verified</span>
        <div>
          <p className="font-bold text-sm text-primary">
            {plans.find(p => p.id === currentPlan) ? `Plan choisi : ${plans.find(p => p.id === currentPlan)?.name}` : 'Aucun plan choisi'}
          </p>
          <p className="text-xs text-on-surface-variant">
            La facturation des abonnements n’est pas encore activée : aucun paiement n’est demandé pour le moment.
          </p>
        </div>
      </div>

      {/* Plan cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {plans.map(plan => {
          const isCurrent = plan.id === currentPlan;
          return (
            <Card
              key={plan.id}
              noPadding
              className={`p-6 flex flex-col justify-between space-y-4 transition-all overflow-visible ${
                plan.highlight
                  ? 'border-2 border-primary shadow-lg relative'
                  : 'border border-outline-variant'
              }`}
            >
              {plan.highlight && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <span className="bg-secondary-container text-primary text-[10px] font-black px-3 py-1 rounded-full shadow">
                    ★ RECOMMANDÉ
                  </span>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <h3 className="text-xl font-black text-primary">{plan.name}</h3>
                  <p className="text-xs text-on-surface-variant mt-0.5">{plan.description}</p>
                </div>

                <div className="py-3 border-y border-outline-variant">
                  <span className="text-3xl font-black text-primary">${plan.price}</span>
                  <span className="text-xs text-on-surface-variant ml-1">{plan.currency}</span>
                </div>

                <ul className="space-y-1.5 text-xs">
                  {plan.features.map((f, i) => (
                    <li key={i} className={`${f.startsWith('✗') ? 'text-on-surface-variant opacity-50' : 'text-on-surface'}`}>
                      {f}
                    </li>
                  ))}
                </ul>
              </div>

              {isCurrent ? (
                <Badge variant="success" size="md" className="text-center justify-center w-full py-2">
                  ✓ Plan Actif
                </Badge>
              ) : (
                <Button
                  variant={plan.highlight ? 'accent' : 'primary'}
                  fullWidth
                  isLoading={isSaving}
                  onClick={() => handleUpgrade(plan.id)}
                >
                  {!currentPlan ? 'Choisir le plan' : plans.findIndex(p => p.id === plan.id) > plans.findIndex(p => p.id === currentPlan) ? 'Passer au plan' : 'Revenir au plan'} {plan.name}
                </Button>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
};
