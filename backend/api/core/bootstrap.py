"""Loads .env before anything else imports config. Import this FIRST in main.py."""
from pathlib import Path

from dotenv import load_dotenv

# api/core/bootstrap.py -> project root is parents[2]
load_dotenv(Path(__file__).resolve().parents[2] / ".env")
