"""ASGI entry point kept stable for Uvicorn and Docker."""

from app.api import create_app
from app.config import load_settings


app = create_app(load_settings())
