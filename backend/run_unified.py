"""Run the private backend modules as one deployable service.

This is deliberately a process supervisor, not a security rewrite. Better Auth
continues to own password/session cryptography while only FastAPI binds to the
container's public interface.
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from dotenv import load_dotenv


ROOT = Path(__file__).resolve().parent.parent
processes: list[subprocess.Popen] = []


def start(name: str, command: list[str], cwd: Path, environment: dict[str, str]) -> None:
    process = subprocess.Popen(command, cwd=cwd, env=environment)
    process._iridai_name = name  # type: ignore[attr-defined]
    processes.append(process)


def stop_all(*_args) -> None:
    for process in processes:
        if process.poll() is None:
            process.terminate()
    deadline = time.monotonic() + 10
    for process in processes:
        remaining = max(0, deadline - time.monotonic())
        try:
            process.wait(timeout=remaining)
        except subprocess.TimeoutExpired:
            process.kill()


def wait_for_http(name: str, process: subprocess.Popen, url: str, timeout: float = 90) -> None:
    """Wait for a private module to finish startup before dependants run."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        code = process.poll()
        if code is not None:
            raise RuntimeError(f"Unified backend module {name} exited during startup with code {code}.")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if 200 <= response.status < 300:
                    return
        except (urllib.error.URLError, TimeoutError, OSError):
            pass
        time.sleep(0.25)
    raise RuntimeError(f"Unified backend module {name} was not ready after {timeout:.0f} seconds.")


def main() -> int:
    # Local venv execution gets the same configuration contract as the former
    # separate commands. Existing shell variables remain authoritative.
    load_dotenv(ROOT / "backend" / ".env", override=False)
    load_dotenv(ROOT / "auth-service" / ".env", override=False)
    environment = os.environ.copy()
    python_path = [
        str(ROOT / "backend"),
        str(ROOT / "timetable" / "src"),
        str(ROOT / "obe-agent-service"),
    ]
    environment["PYTHONPATH"] = os.pathsep.join(
        python_path + ([environment["PYTHONPATH"]] if environment.get("PYTHONPATH") else [])
    )

    signal.signal(signal.SIGTERM, stop_all)
    signal.signal(signal.SIGINT, stop_all)

    start("auth", ["node", "src/server.js"], ROOT / "auth-service", environment)
    # The auth process owns both Better Auth and application migrations. Its
    # health endpoint is exposed only after those migrations have completed,
    # so FastAPI cannot reconcile enrollment state against a stale schema.
    try:
        wait_for_http("auth", processes[-1], "http://127.0.0.1:3005/health")
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        stop_all()
        return 1
    start(
        "obe",
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8010"],
        ROOT / "obe-agent-service",
        environment,
    )
    start(
        "timetable",
        [sys.executable, "-m", "uvicorn", "timetable.main:app", "--host", "127.0.0.1", "--port", "8020"],
        ROOT / "timetable",
        environment,
    )
    try:
        wait_for_http('timetable', processes[-1], 'http://127.0.0.1:8020/health/ready')
    except RuntimeError as exc:
        print(str(exc), file=sys.stderr)
        stop_all()
        return 1
    start(
        "api",
        [sys.executable, "-m", "uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8000"],
        ROOT / "backend",
        environment,
    )

    try:
        while True:
            for process in processes:
                code = process.poll()
                if code is not None:
                    name = getattr(process, "_iridai_name", "module")
                    print(f"Unified backend module {name} exited with code {code}.", file=sys.stderr)
                    stop_all()
                    return code or 1
            time.sleep(0.25)
    finally:
        stop_all()


if __name__ == "__main__":
    raise SystemExit(main())
