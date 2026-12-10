"""
backend/app.py
Point d'entrée Flask principal du projet RO (CDRS).
"""
from flask import Flask, jsonify
from flask_cors import CORS

from module_2.api import module_2_bp


def create_app():
    app = Flask(__name__)
    CORS(app)
    app.register_blueprint(module_2_bp)

    @app.route("/api/health", methods=["GET"])
    def health():
        return jsonify({"status": "ok", "modules": ["module_2"]}), 200

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
