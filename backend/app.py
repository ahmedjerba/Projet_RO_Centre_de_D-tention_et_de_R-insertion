from flask import Flask
from flask_cors import CORS

from module_1.api import bp as bp1
# Les autres membres ajoutent leur ligne ici :
# from module_2.api import bp as bp2
# ...

app = Flask(__name__)
CORS(app)

app.register_blueprint(bp1)
# app.register_blueprint(bp2)
# ...

if __name__ == "__main__":
    app.run(debug=True, port=5000)