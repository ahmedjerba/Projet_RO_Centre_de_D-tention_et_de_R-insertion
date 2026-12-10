import { EmptyState, ModulePage } from '../components/ui';

export function Module7({ onNavigate }) {
  return (
    <ModulePage
      titre="M7 — Transport et livraisons"
      typeModele="PLNE"
      description="Organise les tournées de véhicules pour livrer les commandes et assurer les transferts."
      recoitDe={[{ id: 6, libelle: 'M6 Approvisionnement' }]}
      envoieA={[{ id: 8, libelle: 'M8 Budget' }]}
      entrees={['commandes.csv', 'vehicules.csv']}
      sorties={['tournees_transport.csv', 'cout_transport.json']}
      onNavigate={onNavigate}
    >
      <EmptyState message="Module en cours de développement." />
    </ModulePage>
  );
}
