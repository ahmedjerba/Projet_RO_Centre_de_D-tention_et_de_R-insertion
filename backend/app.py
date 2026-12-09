"""
backend/app.py : point d'entrée Flask de la suite CDRS.
Lancement : python app.py  ->  http://localhost:5000

Découverte automatique des blueprints `bp` exposés dans `backend/module_*/api.py`.
Les modules non encore implémentés (fichiers vides) sont ignorés proprement.
"""
from __future__ import annotations

import importlib
import sys
import traceback
from pathlib import Path

from flask import Blueprint, Flask, jsonify
from flask_cors import CORS

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def create_app() -> Flask:
    app = Flask(__name__)
    app.json.sort_keys = False
    CORS(app)

    modules_status: dict[str, str] = {}
    for api_path in sorted(BACKEND_DIR.glob("module_*/api.py")):
        mod_name = api_path.parent.name
        if api_path.stat().st_size == 0:
            modules_status[mod_name] = "vide"
            continue
        try:
            module_obj = importlib.import_module(f"{mod_name}.api")
            bp = getattr(module_obj, "bp", None)
        except Exception as exc:
            modules_status[mod_name] = f"erreur: {exc}"
            print(
                f"[app] {mod_name} ignoré ({exc}):\n{traceback.format_exc()}",
                file=sys.stderr,
            )
            continue

        if isinstance(bp, Blueprint):
            app.register_blueprint(bp)
            modules_status[mod_name] = "ok"
        else:
            modules_status[mod_name] = "blueprint absent"

    @app.get("/api/health")
    def health():
        return jsonify({"status": "ok", "modules": modules_status})

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
