"""Start the API.

Locally: python run.py
In production: gunicorn --workers 1 --threads 8 --timeout 60 --bind 0.0.0.0:$PORT run:app
(one worker, because the radar and rate limits live in memory unless REDIS_URL is set)
"""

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
