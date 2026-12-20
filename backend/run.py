"""Start the API for local development: python run.py"""

import os

from app import create_app

app = create_app()

if __name__ == "__main__":
    # 5050 because macOS AirPlay Receiver holds port 5000.
    app.run(
        host="127.0.0.1",
        port=int(os.getenv("PORT", "5050")),
        debug=os.getenv("FLASK_DEBUG", "1") == "1",
        threaded=True,
    )
