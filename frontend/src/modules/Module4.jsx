import { EmptyState, ModulePage } from '../components/ui';

export function Module4({ onNavigate }) {
  return (
    <ModulePage
      titre="M4 — Ateliers et réinsertion"
      typeModele="PLNE"
      description="Affecte les résidents aux ateliers de formation et de travail selon les places et les profils."
      recoitDe={[{ id: 1, libelle: 'M1 Hébergement' }]}
      envoieA={[{ id: 8, libelle: 'M8 Budget' }]}
      entrees={['residents_affectes.csv', 'ateliers.csv']}
      sorties={['affectation_ateliers.csv', 'heures_ateliers.json']}
      onNavigate={onNavigate}
    >
      <EmptyState message="Module en cours de développement." />
    </ModulePage>
  );
}
