import { EmptyState, ModulePage } from '../components/ui';

export function Module8({ onNavigate }) {
  return (
    <ModulePage
      titre="M8 — Arbitrage budgétaire global"
      typeModele="PLM"
      description="Consolide les coûts de tous les modules et arbitre les enveloppes sous contrainte budgétaire."
      recoitDe={[
        { id: 1, libelle: 'M1 Hébergement' },
        { id: 2, libelle: 'M2 Agents' },
        { id: 3, libelle: 'M3 Nutrition' },
        { id: 4, libelle: 'M4 Ateliers' },
        { id: 5, libelle: 'M5 Rondes' },
        { id: 6, libelle: 'M6 Approvisionnement' },
        { id: 7, libelle: 'M7 Transport' },
      ]}
      entrees={['cout_total.json', 'cout_agents.json', 'cout_approvisionnement.json', 'cout_transport.json']}
      sorties={['arbitrage_budget.csv', 'synthese_budget.json']}
      onNavigate={onNavigate}
    >
      <EmptyState message="Module en cours de développement." />
    </ModulePage>
  );
}
