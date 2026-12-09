import { EmptyState, ModulePage } from '../components/ui';

export function Module3({ onNavigate }) {
  return (
    <ModulePage
      titre="M3 — Nutrition et menus"
      typeModele="PL"
      description="Compose les menus quotidiens à coût minimal sous contraintes nutritionnelles et effectifs par aile."
      recoitDe={[{ id: 1, libelle: 'M1 Hébergement' }]}
      envoieA={[
        { id: 6, libelle: 'M6 Approvisionnement' },
        { id: 8, libelle: 'M8 Budget' },
      ]}
      entrees={['residents_affectes.csv', 'aliments.csv']}
      sorties={['menus.csv', 'besoins_denrees.csv']}
      onNavigate={onNavigate}
    >
      <EmptyState message="Module en cours de développement." />
    </ModulePage>
  );
}
