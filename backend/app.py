"""
backend/app.py : point d'entrée Flask de la suite CDRS.
Lancement : python app.py  ->  http://localhost:5000

Découverte automatique : NE PAS modifier ce fichier pour ajouter un module.
Chaque module expose dans backend/module_X/api.py une variable `bp` (Blueprint Flask) ;
elle est enregistrée automatiquement au démarrage. Un module vide ou en erreur
est signalé dans la console sans empêcher les autres de démarrer.
"""
import importlib
import sys
import traceback
from pathlib import Path

from flask import Blueprint, Flask, jsonify
from flask_cors import CORS

BACKEND = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND))   # fonctionne aussi avec « python backend/app.py »

app = Flask(__name__)
CORS(app)

MODULES = {}   # nom du module -> "ok" ou message d'erreur
for api in sorted(BACKEND.glob("module_*/api.py")):
    nom = api.parent.name
    try:
        bp = getattr(importlib.import_module(f"{nom}.api"), "bp", None)
    except Exception as e:  # le module d'un autre membre ne doit pas bloquer le serveur
        MODULES[nom] = f"erreur à l'import : {e}"
        print(f"[app] {nom} ignoré, erreur à l'import :\n{traceback.format_exc()}", file=sys.stderr)
        continue
    if isinstance(bp, Blueprint):
        app.register_blueprint(bp)
        MODULES[nom] = "ok"
    else:
        MODULES[nom] = "pas de blueprint `bp` dans api.py"
print("[app] modules :", ", ".join(f"{k} ({v})" for k, v in MODULES.items()))


@app.route("/api/health")
def health():
    return jsonify({"status": "ok", "modules": MODULES})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
