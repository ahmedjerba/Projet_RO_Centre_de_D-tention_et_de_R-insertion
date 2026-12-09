"""Application Flask du projet RO.

Sert les API des modules. Le module 3 (Nutrition & Restauration) est exposé
sous /api/module_3 via son blueprint.
"""

from flask import Flask
from flask_cors import CORS

from module_3.api import bp as bp3

app = Flask(__name__)
CORS(app)
app.register_blueprint(bp3)


@app.get("/")
def accueil():
    """Route racine minimale pour vérifier que le serveur est en ligne."""
    return {
        "status": "ok",
        "message": "API du projet RO — voir /api/module_3/health",
    }


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
