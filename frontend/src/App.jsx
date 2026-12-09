import { Component, Suspense, lazy, useState } from 'react'
import './App.css'

/*
 * Découverte automatique des modules : NE PAS modifier ce fichier pour ajouter un module.
 * Chaque membre crée seulement son dossier :
 *   src/modules/module_X/index.jsx    -> export default du composant React
 *   src/modules/module_X/module.json  -> { "titre": "...", "type": "PL|PLNE|PLM", "description": "..." }
 * Tous les autres fichiers du module (composants, CSS, utilitaires) restent dans ce dossier.
 */
const chargeurs = import.meta.glob('./modules/module_*/index.jsx')
const metas = import.meta.glob('./modules/module_*/module.json', { eager: true, import: 'default' })

const NB_MODULES = 8
const MODULES = Array.from({ length: NB_MODULES }, (_, i) => {
  const id = i + 1
  const dossier = `./modules/module_${id}`
  const meta = metas[`${dossier}/module.json`] ?? {}
  const chargeur = chargeurs[`${dossier}/index.jsx`]
  return {
    id,
    titre: meta.titre ?? `Module ${id}`,
    type: meta.type ?? '',
    description: meta.description ?? '',
    // lazy : le code d'un module n'est chargé qu'à l'ouverture de son onglet
    Composant: chargeur ? lazy(chargeur) : null,
  }
})

// Une erreur dans un module n'empêche pas les autres de fonctionner
class IsolationModule extends Component {
  state = { erreur: null }
  static getDerivedStateFromError(erreur) {
    return { erreur }
  }
  render() {
    if (this.state.erreur)
      return (
        <div className="app-erreur">
          <strong>Le module {this.props.id} a rencontré une erreur.</strong>
          <pre>{String(this.state.erreur?.message ?? this.state.erreur)}</pre>
        </div>
      )
    return this.props.children
  }
}

function App() {
  const [actif, setActif] = useState(() => (MODULES.find((m) => m.Composant) ?? MODULES[0]).id)
  const mod = MODULES.find((m) => m.id === actif)
  const { Composant } = mod

  return (
    <div className="app">
      <nav className="app-nav">
        <div className="app-logo">
          CDRS <span>Aide à la décision</span>
        </div>
        {MODULES.map((m) => (
          <button
            key={m.id}
            className={(m.id === actif ? 'actif' : '') + (m.Composant ? '' : ' absent')}
            onClick={() => setActif(m.id)}
            title={m.description}
          >
            <b>M{m.id}</b> {m.titre} {m.type && <small>{m.type}</small>}
          </button>
        ))}
      </nav>
      <main className="app-contenu">
        {Composant ? (
          <IsolationModule key={mod.id} id={mod.id}>
            <Suspense fallback={<p className="app-vide">Chargement du module {mod.id}…</p>}>
              <Composant onNavigate={setActif} />
            </Suspense>
          </IsolationModule>
        ) : (
          <p className="app-vide">
            Module {mod.id} : en cours de développement (dossier <code>src/modules/module_{mod.id}/</code> absent).
          </p>
        )}
      </main>
    </div>
  )
}

export default App
