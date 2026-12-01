import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { financeService, schoolService } from '../../services/api';
import { TuitionInvoice, School } from '../../types';
import { Card } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { Modal } from '../../components/common/Modal';
import { Select } from '../../components/common/Select';
import { Input } from '../../components/common/Input';
import { useSelectedChild } from '../../hooks/useSelectedChild';
import { ChildSwitcher, NoChildNotice } from '../../components/parent/ChildSwitcher';
import { useNotification } from '../../context/NotificationContext';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';

export interface ParentFinancesPageProps {}

export const ParentFinancesPage: React.FC<ParentFinancesPageProps> = () => {
  const [invoices, setInvoices] = useState<TuitionInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedInvoice, setSelectedInvoice] = useState<TuitionInvoice | null>(null);
  const [paymentMethod, setPaymentMethod] = useState('M-Pesa');
  const [reference, setReference] = useState('');
  const [school, setSchool] = useState<School | undefined>(undefined);
  const { selected, loading: childLoading } = useSelectedChild();
  const [isProcessing, setIsProcessing] = useState(false);
  const { notify } = useNotification();

  useEffect(() => {
    if (childLoading) return;
    if (!selected) {
      setLoading(false);
      return;
    }
    const fetch = async () => {
      setLoading(true);
      try {
        const [data, mySchool] = await Promise.all([financeService.getInvoices(selected.id), schoolService.getMySchool()]);
        setInvoices(data);
        setSchool(mySchool);
      } finally {
        setLoading(false);
      }
    };
    fetch();
  }, [selected?.id, childLoading]);

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice) return;
    if (reference.trim().length < 4) {
      notify('error', 'Référence manquante', 'Saisissez la référence de la transaction reçue par SMS après votre paiement.');
      return;
    }
    setIsProcessing(true);
    try {
      await financeService.declarePayment(selectedInvoice.id, paymentMethod, reference.trim());
      setInvoices(prev => prev.map(i =>
        i.id === selectedInvoice.id
          ? { ...i, paymentDeclaredAt: new Date().toISOString(), paymentDeclaredMethod: paymentMethod, paymentDeclaredReference: reference.trim() }
          : i
      ));
      setSelectedInvoice(null);
      setReference('');
      notify('success', 'Paiement déclaré', 'L’école vérifiera votre versement puis validera la facture. Le reçu sera disponible après validation.');
    } catch (err: any) {
      notify('error', 'Déclaration impossible', err?.message || 'Veuillez réessayer dans un instant.');
    } finally {
      setIsProcessing(false);
    }
  };

  const totalPaid = invoices.filter(i => i.status === 'PAYE').reduce((sum, i) => sum + i.amountUSD, 0);
  const totalPending = invoices.filter(i => i.status === 'EN_ATTENTE').reduce((sum, i) => sum + i.amountUSD, 0);

  if (loading || childLoading) return <LoadingSpinner message="Chargement du dossier financier..." />;
  if (!selected) return <NoChildNotice />;

  return (
    <div className="space-y-6 pb-16">
      <ChildSwitcher />
      {/* Header */}
      <div>
        <h1 className="text-2xl font-black text-primary tracking-tight">
          Gestion des Frais Scolaires & Paiements
        </h1>
        <p className="text-xs text-on-surface-variant">
          Minerval, tranches scolaires et reçus officiels — Paiement Mobile Money disponible
        </p>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 gap-4">
        <Card noPadding className="p-4 border-l-4 border-l-success">
          <span className="text-[10px] uppercase font-bold text-on-surface-variant block">Total Réglé</span>
          <span className="text-2xl font-black text-success mt-1 block">${totalPaid} USD</span>
        </Card>
        <Card noPadding className={`p-4 border-l-4 ${totalPending > 0 ? 'border-l-warning' : 'border-l-success'}`}>
          <span className="text-[10px] uppercase font-bold text-on-surface-variant block">Solde Restant</span>
          <span className={`text-2xl font-black mt-1 block ${totalPending > 0 ? 'text-warning' : 'text-success'}`}>
            ${totalPending} USD
          </span>
        </Card>
      </div>

      {/* Invoices */}
      <div className="space-y-4">
        {invoices.map(inv => (
          <Card key={inv.id} noPadding className={`p-5 border-l-4 ${inv.status === 'PAYE' ? 'border-l-success' : 'border-l-warning'}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-sm text-primary">{inv.tranche}</span>
                  <Badge variant={inv.status === 'PAYE' ? 'success' : 'warning'} size="sm" dot>
                    {inv.status === 'PAYE' ? 'Encaissé' : 'À Payer'}
                  </Badge>
                </div>
                <p className="text-xs text-on-surface-variant">
                  Facture #{inv.invoiceNumber} • Année scolaire {inv.academicYear}
                </p>
                {inv.status === 'PAYE' ? (
                  <p className="text-xs text-success font-semibold">
                    Payé le {inv.paymentDate} via {inv.paymentMethod}
                  </p>
                ) : inv.paymentDeclaredAt ? (
                  <p className="text-xs text-primary font-semibold">
                    Paiement déclaré via {inv.paymentDeclaredMethod} (réf. {inv.paymentDeclaredReference}) · en attente de validation par l’école
                  </p>
                ) : (
                  <p className="text-xs text-warning font-semibold">
                    Échéance : {inv.dueDate}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <span className="text-xl font-black text-primary block">${inv.amountUSD} USD</span>
                  <span className="text-[10px] text-on-surface-variant">{inv.amountCDF.toLocaleString()} FC</span>
                </div>

                {inv.status === 'PAYE' ? (
                  <Link to={`/parent/finances/receipt/${inv.id}`}>
                    <Button variant="outline" size="sm" icon="receipt">
                      Reçu
                    </Button>
                  </Link>
                ) : inv.status === 'ANNULE' ? null : inv.paymentDeclaredAt ? (
                  <Badge variant="warning" size="sm" icon="hourglass_top">En attente de validation</Badge>
                ) : (
                  <Button variant="accent" size="sm" icon="payment" onClick={() => setSelectedInvoice(inv)}>
                    Régler cette facture
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Payment Modal */}
      <Modal
        isOpen={!!selectedInvoice}
        onClose={() => setSelectedInvoice(null)}
        title="Paiement des Frais Scolaires"
        subtitle={`${selectedInvoice?.tranche} — ${selectedInvoice?.studentName}`}
      >
        <form onSubmit={handlePay} className="space-y-4">
          <div className="p-4 bg-surface-container-low rounded-xl space-y-1 text-xs">
            <p className="font-bold text-base text-primary">${selectedInvoice?.amountUSD} USD</p>
            <p className="text-on-surface-variant">{(selectedInvoice?.amountCDF || 0).toLocaleString()} FC (montant indicatif, taux de l’école)</p>
            <p className="text-on-surface-variant">{selectedInvoice?.tranche} • Année {selectedInvoice?.academicYear}</p>
          </div>

          <Select
            label="Opérateur Mobile Money utilisé *"
            options={['M-Pesa', 'Orange Money', 'Airtel Money']}
            value={paymentMethod}
            onChange={e => setPaymentMethod(e.target.value)}
          />

          {school?.paymentPhone ? (
            <div className="p-4 rounded-lg border border-outline-variant bg-surface-container-low text-center space-y-1">
              <p className="text-[11px] text-on-surface-variant">1. Envoyez le montant au numéro de l’école :</p>
              <p className="text-2xl font-black tracking-wider text-primary">{school.paymentPhone}</p>
              {school.paymentAccountName && (
                <p className="text-[11px] text-on-surface-variant">
                  Bénéficiaire : <strong>{school.paymentAccountName}</strong>. Vérifiez ce nom avant de confirmer le transfert.
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-error bg-error-container p-3 rounded-lg">
              L’école n’a pas encore publié son numéro de paiement. Contactez le secrétariat avant de payer.
            </p>
          )}

          <Input
            label="2. Référence de la transaction (reçue par SMS) *"
            placeholder="Ex. : MP261127.1234.A56789"
            icon="receipt_long"
            value={reference}
            onChange={e => setReference(e.target.value)}
            maxLength={100}
            required
          />

          <p className="text-[10px] text-on-surface-variant bg-surface-container p-3 rounded-lg">
            Votre paiement est validé par le secrétariat ou la trésorerie après vérification du versement. Le reçu est disponible une fois la facture validée. Ne communiquez jamais votre code secret.
          </p>

          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setSelectedInvoice(null)}>
              Annuler
            </Button>
            <Button variant="accent" type="submit" icon="send" isLoading={isProcessing} disabled={!school?.paymentPhone}>
              J’ai effectué le paiement
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
