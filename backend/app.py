from __future__ import annotations

import sys
from pathlib import Path

from flask import Flask, jsonify
from flask_cors import CORS

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from module_1.api import bp as module_1_bp
from module_4.api import bp as module_4_bp


def create_app() -> Flask:
    app = Flask(__name__)
    app.json.sort_keys = False
    CORS(app)

    # Enregistrement des modules (1 ligne par module)
    app.register_blueprint(module_1_bp)
    app.register_blueprint(module_4_bp)

    @app.get("/api/health")
    def health():
        return jsonify(
            {
                "status": "ok",
                "modules": sorted(app.blueprints.keys()),
            }
        )

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
