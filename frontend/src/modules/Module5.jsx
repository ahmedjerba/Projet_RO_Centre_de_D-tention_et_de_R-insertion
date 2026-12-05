import { EmptyState, ModulePage } from '../components/ui';

export function Module5({ onNavigate }) {
  return (
    <ModulePage
      titre="M5 — Rondes de surveillance"
      typeModele="PLNE"
      description="Détermine les tournées de ronde couvrant l'ensemble des zones sensibles dans les délais requis."
      envoieA={[{ id: 8, libelle: 'M8 Budget' }]}
      entrees={['zones.csv', 'graphe_rondes.csv']}
      sorties={['tournees_rondes.csv']}
      onNavigate={onNavigate}
    >
      <EmptyState message="Module en cours de développement." />
    </ModulePage>
  );
}
