"""FastAPI app entrypoint for the timetable generation service."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import os

from timetable.api import router as timetable_router

app = FastAPI(
    title="Timetable Service",
    description="CP-SAT based academic timetable generation.",
    version="1.0.0",
)

CORS_ORIGINS = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization"],
)

app.include_router(timetable_router)