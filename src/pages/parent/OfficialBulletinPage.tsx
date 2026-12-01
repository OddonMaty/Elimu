import React, { useEffect, useState } from 'react';
import { gradeService } from '../../services/api';
import { ReportCard } from '../../types';
import { OfficialBulletin } from '../../components/official/OfficialBulletin';
import { Button } from '../../components/common/Button';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { useSelectedChild } from '../../hooks/useSelectedChild';
import { ChildSwitcher, NoChildNotice } from '../../components/parent/ChildSwitcher';

export interface OfficialBulletinPageProps {}

export const OfficialBulletinPage: React.FC<OfficialBulletinPageProps> = () => {
  const [report, setReport] = useState<ReportCard | null>(null);
  const [loading, setLoading] = useState(true);
  const { selected, loading: childLoading } = useSelectedChild();

  useEffect(() => {
    if (childLoading) return;
    if (!selected) {
      setLoading(false);
      return;
    }
    const fetch = async () => {
      setLoading(true);
      try {
        setReport(await gradeService.getReportCard(selected.id));
      } finally {
        setLoading(false);
      }
    };
    fetch();
  }, [selected?.id, childLoading]);

  if (loading || childLoading) return <LoadingSpinner message="Génération du bulletin officiel..." />;
  if (!selected) return <NoChildNotice />;
  if (!report) {
    return (
      <div className="space-y-4 pb-16">
        <ChildSwitcher />
        <div className="p-6 rounded-xl border border-outline-variant bg-surface-container-lowest text-center">
          <h3 className="text-lg font-black text-primary">Aucun bulletin disponible pour le moment</h3>
          <p className="text-xs text-on-surface-variant">L’école n’a pas encore publié le bulletin de {selected.firstName}.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-16">
      <div className="print:hidden"><ChildSwitcher /></div>
      <div className="flex items-center justify-between print:hidden">
        <div>
          <h1 className="text-2xl font-black text-primary tracking-tight">
            Bulletin Officiel EPST — République Démocratique du Congo
          </h1>
          <p className="text-xs text-on-surface-variant">
            Document officiel conforme aux directives du Ministère de l'EPST-RDC
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" icon="print" onClick={() => window.print()}>
            Imprimer / Sauvegarder PDF
          </Button>
        </div>
      </div>

      <OfficialBulletin reportCard={report} />
    </div>
  );
};
