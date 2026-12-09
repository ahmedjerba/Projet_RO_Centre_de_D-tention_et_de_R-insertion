import { EmptyState, ModulePage } from '../components/ui';

export function Module6({ onNavigate }) {
    return (
        <ModulePage
            titre="M6 — Approvisionnement et stocks"
            typeModele="PLM"
            description="Planifie les commandes et les niveaux de stock à partir des besoins alimentaires calculés."
            recoitDe={[{ id: 3, libelle: 'M3 Nutrition' }]}
            envoieA={[
                { id: 7, libelle: 'M7 Transport' },
                { id: 8, libelle: 'M8 Budget' },
            ]}
            entrees={['besoins_denrees.csv', 'fournisseurs.csv']}
            sorties={['commandes.csv', 'cout_approvisionnement.json']}
            onNavigate={onNavigate}
        >
            <EmptyState message="Module en cours de développement." />
        </ModulePage>
    );
}
