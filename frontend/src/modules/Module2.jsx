import { EmptyState, ModulePage } from '../components/ui';

export function Module2({ onNavigate }) {
  return (
    <ModulePage
      titre="M2 — Planification des agents"
      typeModele="PLNE"
      description="Planifie les équipes d'agents par aile et par quart selon l'occupation issue de l'hébergement."
      recoitDe={[{ id: 1, libelle: 'M1 Hébergement' }]}
      envoieA={[{ id: 8, libelle: 'M8 Budget' }]}
      entrees={['residents_affectes.csv', 'agents.csv']}
      sorties={['planning_agents.csv', 'cout_agents.json']}
      onNavigate={onNavigate}
    >
      <EmptyState message="Module en cours de développement." />
    </ModulePage>
  );
}
