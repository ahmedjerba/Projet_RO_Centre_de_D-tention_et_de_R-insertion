"""
run_chain.py : Exécution déterministe à passage unique de la chaîne CDRS.
Ordre canonique : M1 -> M3 -> M6 -> M2 -> M5 -> M7 -> M4 -> M8
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
for p in (str(ROOT), str(BACKEND)):
    if p not in sys.path:
        sys.path.insert(0, p)

from backend.module_1.solver import solve as solve_m1
from backend.module_2.solver import solve as solve_m2
from backend.module_3.solver import solve as solve_m3
from backend.module_4.solver import solve as solve_m4
from backend.module_5.solver import solve as solve_m5
from backend.module_6.solver import solve as solve_m6
from backend.module_7.solver import solve as solve_m7
from backend.module_8.solver import solve as solve_m8


def run_chain() -> dict:
    r1 = solve_m1({"nom": "base"})
    r3 = solve_m3({"nom": "base", "source_stock": "produits"})
    r6 = solve_m6({"nom": "base"})
    r2 = solve_m2({"nom": "base"})
    r5 = solve_m5({"nom": "base"})
    r7 = solve_m7({"nom": "base"})
    r4 = solve_m4(export=True)
    r8 = solve_m8(scenario_id="base")
    return {
        "M1": r1,
        "M3": r3,
        "M6": r6,
        "M2": r2,
        "M5": r5,
        "M7": r7,
        "M4": r4,
        "M8": r8,
    }


if __name__ == "__main__":
    res = run_chain()
    for k, v in res.items():
        print(f"{k}: status={v.get('status')} cout_total={v.get('cout_total', v.get('objectif'))}")
