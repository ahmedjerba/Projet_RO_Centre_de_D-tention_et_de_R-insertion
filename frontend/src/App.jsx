import { useEffect, useState } from 'react';
import { AppShell, EmptyState, ModulePage } from './components/ui';
import './App.css';

const modulesGlob = import.meta.glob('./modules/Module*.jsx', { eager: true });

function obtenirComposantModule(id) {
  const chemin = `./modules/Module${id}.jsx`;
  const mod = modulesGlob[chemin];
  if (!mod) return null;
  return mod[`Module${id}`] || mod.default || null;
}

const GROUPES_MODULES = [
  {
    titre: 'Point de départ',
    modules: [
      {
        id: 1,
        nomCourt: 'Hébergement',
        typeModele: 'PLNE',
        description: 'Affecte les résidents aux cellules des ailes A, B et C selon les capacités.',
        lit: 'residents.csv, cellules.csv',
        produit: 'residents_affectes.csv, cout_total.json',
      },
    ],
  },
  {
    titre: 'Opérations',
    modules: [
      {
        id: 2,
        nomCourt: 'Agents',
        typeModele: 'PLNE',
        description: 'Planifie les quarts de travail des agents par aile.',
        lit: 'residents_affectes.csv, agents.csv',
        produit: 'planning_agents.csv, cout_agents.json',
      },
      {
        id: 3,
        nomCourt: 'Nutrition',
        typeModele: 'PL',
        description: 'Calcule les menus quotidiens à coût minimal sous contraintes nutritionnelles.',
        lit: 'residents_affectes.csv, aliments.csv',
        produit: 'menus.csv, besoins_denrees.csv',
      },
      {
        id: 4,
        nomCourt: 'Ateliers',
        typeModele: 'PLNE',
        description: 'Répartit les résidents dans les ateliers de formation et de travail.',
        lit: 'residents_affectes.csv, ateliers.csv',
        produit: 'affectation_ateliers.csv, heures_ateliers.json',
      },
      {
        id: 5,
        nomCourt: 'Rondes',
        typeModele: 'PLNE',
        description: 'Organise les tournées de surveillance des zones sensibles.',
        lit: 'zones.csv, graphe_rondes.csv',
        produit: 'tournees_rondes.csv',
      },
      {
        id: 6,
        nomCourt: 'Approvisionnement',
        typeModele: 'PLM',
        description: 'Planifie les commandes et les niveaux de stock à partir des besoins en denrées.',
        lit: 'besoins_denrees.csv, fournisseurs.csv',
        produit: 'commandes.csv, cout_approvisionnement.json',
      },
      {
        id: 7,
        nomCourt: 'Transport',
        typeModele: 'PLNE',
        description: 'Planifie les tournées de livraison des commandes.',
        lit: 'commandes.csv, vehicules.csv',
        produit: 'tournees_transport.csv, cout_transport.json',
      },
    ],
  },
  {
    titre: 'Arbitrage',
    modules: [
      {
        id: 8,
        nomCourt: 'Budget',
        typeModele: 'PLM',
        description: 'Consolide les coûts de l’ensemble des modules et arbitre les enveloppes.',
        lit: 'cout_total.json, cout_agents.json, cout_approvisionnement.json, cout_transport.json',
        produit: 'arbitrage_budget.csv, synthese_budget.json',
      },
    ],
  },
];

const TOUS_MODULES = GROUPES_MODULES.flatMap((g) => g.modules);

function lireModuleDepuisHash() {
  const match = window.location.hash.match(/^#\/module-(\d+)$/);
  if (!match) return null;
  const id = Number(match[1]);
  return TOUS_MODULES.some((m) => m.id === id) ? id : null;
}

function Accueil({ onSelectModule }) {
  return (
    <div className="cdrs-accueil">
      <header className="cdrs-accueil__header">
        <h1 className="cdrs-accueil__titre">
          Centre de Détention et Réinsertion Sociale
        </h1>
        <p className="cdrs-accueil__intro">
          Suite d’aide à la décision regroupant huit modèles d’optimisation. Les modules
          fonctionnent de manière indépendante et communiquent uniquement par fichiers
          CSV et JSON déposés dans le répertoire de données partagé.
        </p>
      </header>

      <div className="cdrs-accueil__groupes">
        {GROUPES_MODULES.map((groupe) => (
          <section key={groupe.titre} className="cdrs-accueil__groupe">
            <h2 className="cdrs-accueil__groupe-titre">{groupe.titre}</h2>
            <ul className="cdrs-accueil__liste">
              {groupe.modules.map((mod) => (
                <li key={mod.id} className="cdrs-accueil__item">
                  <div className="cdrs-accueil__item-entete">
                    <a
                      href={`#/module-${mod.id}`}
                      className="cdrs-accueil__lien"
                      onClick={(e) => {
                        e.preventDefault();
                        onSelectModule(mod.id);
                      }}
                    >
                      M{mod.id} — {mod.nomCourt}
                    </a>
                    <span className="cdrs-accueil__modele">{mod.typeModele}</span>
                  </div>
                  <p className="cdrs-accueil__desc">{mod.description}</p>
                  <p className="cdrs-accueil__io">
                    Lit : {mod.lit}. Produit : {mod.produit}.
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function ModulePlaceholder({ moduleInfo, onNavigate }) {
  return (
    <ModulePage
      titre={`M${moduleInfo.id} — ${moduleInfo.nomCourt}`}
      typeModele={moduleInfo.typeModele}
      description={moduleInfo.description}
      entrees={moduleInfo.lit.split(',').map((s) => s.trim())}
      sorties={moduleInfo.produit.split(',').map((s) => s.trim())}
      onNavigate={onNavigate}
    >
      <EmptyState message="Module en cours de développement." />
    </ModulePage>
  );
}

export default function App() {
  const [moduleActif, setModuleActif] = useState(lireModuleDepuisHash);

  useEffect(() => {
    const surChangementHash = () => {
      setModuleActif(lireModuleDepuisHash());
    };
    window.addEventListener('hashchange', surChangementHash);
    return () => window.removeEventListener('hashchange', surChangementHash);
  }, []);

  const naviguer = (id) => {
    const cible = id ? `#/module-${id}` : '#/';
    if (window.location.hash !== cible) {
      window.location.hash = cible;
    }
    setModuleActif(id);
    window.scrollTo(0, 0);
  };

  const moduleCourant = TOUS_MODULES.find((m) => m.id === moduleActif);
  const ComposantModule = moduleCourant ? obtenirComposantModule(moduleCourant.id) : null;

  return (
    <AppShell
      groupes={GROUPES_MODULES}
      moduleActif={moduleActif}
      onSelectModule={naviguer}
    >
      {moduleCourant ? (
        ComposantModule ? (
          <ComposantModule onNavigate={naviguer} />
        ) : (
          <ModulePlaceholder moduleInfo={moduleCourant} onNavigate={naviguer} />
        )
      ) : (
        <Accueil onSelectModule={naviguer} />
      )}
    </AppShell>
  );
}
