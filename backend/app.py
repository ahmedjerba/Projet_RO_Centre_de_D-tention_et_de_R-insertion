"""
backend/app.py : point d'entrée Flask de la suite CDRS.
Chaque module enregistre son blueprint ici (une ligne par module).
Lancement : python app.py  ->  http://localhost:5000
"""
from flask import Flask, jsonify
from flask_cors import CORS

from module_6.api import bp as module_6_bp

app = Flask(__name__)
CORS(app)

app.register_blueprint(module_6_bp)


@app.route("/api/health")
def health():
    return jsonify({"status": "ok"})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
