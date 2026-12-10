"""
Tests unitaires et d'intégration pour le Module 2 (Planning des agents de sécurité).
Exécution : backend/venv/bin/python -m unittest backend/module_2/test_module_2.py
"""
import json
import sys
import unittest
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app import app  # noqa: E402
from module_2.solver import DATA_IN, DATA_OUT, solve  # noqa: E402


class TestModule2(unittest.TestCase):
    def _verifier_contraintes_solution(self, res, data_in=DATA_IN):
        df_plan = pd.DataFrame(res["resultats"])
        df_eq = pd.DataFrame(res["equipes"])
        agents = pd.read_csv(data_in / "agents.csv").set_index("id_agent")
        equipes = pd.read_csv(data_in / "equipes.csv").set_index("id_equipe")
        periodes = pd.read_csv(data_in / "periodes.csv")
        ordre_vac = {"matin": 0, "soir": 1, "nuit": 2}
        periodes["_v"] = periodes["vacation"].map(ordre_vac)
        periodes = periodes.sort_values(["num_jour", "_v"]).reset_index(drop=True)
        T = periodes["id_periode"].tolist()
        per_jour = dict(zip(periodes["id_periode"], periodes["num_jour"].astype(str)))
        per_vac = dict(zip(periodes["id_periode"], periodes["vacation"]))

        # C1 : couverture minimale par période
        counts_t = df_plan.groupby("id_periode").size().to_dict()
        for t in T:
            self.assertGreaterEqual(counts_t.get(t, 0), res["besoin_par_periode"])

        # C2 : unicité d'affectation par (agent, période)
        dups = df_plan.groupby(["id_agent", "id_periode"]).size()
        self.assertTrue((dups <= 1).all())

        # C4 : disponibilité et vacations autorisées
        for _, row in df_plan.iterrows():
            ag = agents.loc[row["id_agent"]]
            dispos = set(str(ag["disponibilite"]).split(";"))
            vacs = set(str(ag["vacations_autorisees"]).split(";"))
            self.assertIn(per_jour[row["id_periode"]], dispos)
            self.assertIn(per_vac[row["id_periode"]], vacs)

        # C5 : règle de repos (au plus 3 vacations sur 4 périodes consécutives)
        work_set = set(zip(df_plan["id_agent"], df_plan["id_periode"]))
        for a in df_plan["id_agent"].unique():
            for idx in range(len(T) - 3):
                worked = sum(1 for tau in T[idx : idx + 4] if (a, tau) in work_set)
                self.assertLessEqual(worked, 3)

        # C6 : effectifs min/max des équipes actives
        for _, row in df_eq.iterrows():
            eq_info = equipes.loc[row["id_equipe"]]
            if row["active"] == 1:
                self.assertGreaterEqual(row["nb_agents"], int(eq_info["effectif_min"]))
                self.assertLessEqual(row["nb_agents"], int(eq_info["effectif_max"]))
            else:
                self.assertEqual(row["nb_agents"], 0)

    def test_01_base_optimal_et_fichiers(self):
        res = solve()
        self.assertEqual(res["status"], "optimal")
        self.assertGreater(res["obj"], 0)
        self.assertEqual(res["besoin_par_periode"], 7)
        self._verifier_contraintes_solution(res)

        cout_path = DATA_OUT / "cout_total.json"
        self.assertTrue(cout_path.exists())
        with open(cout_path, encoding="utf-8") as f:
            contrat = json.load(f)
        self.assertEqual(contrat["module"], 2)
        self.assertEqual(contrat["departement"], "Securite")
        self.assertAlmostEqual(contrat["cout_total"], res["obj"], places=2)
        self.assertTrue((DATA_OUT / "planning_agents.csv").exists())
        self.assertTrue((DATA_OUT / "equipes_actives.csv").exists())

    def test_02_scenario_effectif_reduit(self):
        base = solve({"nom": "base"})
        sc1 = solve({"nom": "effectif_reduit", "reduction_effectif": 0.15})
        self.assertEqual(sc1["status"], "optimal")
        self.assertEqual(sc1["nb_agents_disponibles"], 18)
        self.assertGreaterEqual(sc1["obj"], base["obj"])
        self._verifier_contraintes_solution(sc1)

    def test_03_scenario_alerte_aile_b(self):
        base = solve({"nom": "base"})
        sc2 = solve({"nom": "alerte_aile_b", "facteur_aile": {"B": 2.0}})
        self.assertEqual(sc2["status"], "optimal")
        self.assertEqual(sc2["besoin_par_periode"], 9)
        self.assertGreater(sc2["obj"], base["obj"])
        self._verifier_contraintes_solution(sc2)

    def test_04_infeasible(self):
        res = solve({"nom": "test_infaisable", "facteur": 3.0})
        self.assertEqual(res["status"], "infeasible")

    def test_05_api_flask_get_et_post(self):
        client = app.test_client()
        r_health = client.get("/api/health")
        self.assertEqual(r_health.status_code, 200)

        r_base = client.get("/api/module_2/run?scenario=base")
        self.assertEqual(r_base.status_code, 200)
        d_base = r_base.get_json()
        self.assertEqual(d_base["status"], "optimal")

        agents_records = pd.read_csv(DATA_IN / "agents.csv").to_dict(orient="records")
        r_post = client.post("/api/module_2/run?scenario=base", json={"agents": agents_records})
        self.assertEqual(r_post.status_code, 200)
        self.assertEqual(r_post.get_json()["status"], "optimal")


if __name__ == "__main__":
    unittest.main(verbosity=2)
