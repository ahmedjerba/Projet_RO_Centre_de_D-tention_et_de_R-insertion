import { useState } from 'react'
import Module8 from './modules/Module8.jsx'
import './App.css'

const MODULES = [
  { id: 1, titre: 'Affectation', type: 'PLNE', composant: null },
  { id: 2, titre: 'Agents de sécurité', type: 'PLM', composant: null },
  { id: 3, titre: 'Nutrition', type: 'PL', composant: null },
  { id: 4, titre: 'Ateliers', type: 'PLNE', composant: null },
  { id: 5, titre: 'Rondes', type: 'PLNE', composant: null },
  { id: 6, titre: 'Approvisionnement', type: 'PLM', composant: null },
  { id: 7, titre: 'Transport', type: 'PLNE', composant: null },
  { id: 8, titre: 'Budget', type: 'PL', composant: Module8 },
]

export default function App() {
  const [actif, setActif] = useState(8)
  const mod = MODULES.find((m) => m.id === actif)
  const Composant = mod.composant

  return (
    <div className="app">
      <nav className="app-nav">
        <div className="app-logo">
          CDRS <span>Aide à la décision</span>
        </div>
        {MODULES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={(m.id === actif ? 'actif' : '') + (m.composant ? '' : ' absent')}
            onClick={() => setActif(m.id)}
          >
            <b>M{m.id}</b> {m.titre} <small>{m.type}</small>
          </button>
        ))}
      </nav>
      <main className="app-contenu">
        {Composant ? (
          <Composant />
        ) : (
          <p className="app-vide">
            Module {mod.id} ({mod.titre}) : en cours d&apos;intégration sur une autre branche.
          </p>
        )}
      </main>
    </div>
  )
}
