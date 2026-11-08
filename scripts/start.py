"""One-command demo: `python scripts/start.py`

1. checks .env exists and an LLM provider is configured
2. `docker compose up -d` and waits for Postgres
3. seeds the database if the warehouse is empty
4. builds the React UI if frontend/dist is missing (needs Node/npm)
5. serves API + UI on http://127.0.0.1:8000

Re-running is safe: every step is skipped if it is already done.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def sh(cmd: list[str], cwd: Path = ROOT, check: bool = True) -> int:
    print("$", " ".join(cmd), flush=True)
    exe = shutil.which(cmd[0]) or cmd[0]  # resolves npm.cmd on Windows
    return subprocess.run([exe, *cmd[1:]], cwd=cwd, check=check).returncode


def fail(msg: str) -> None:
    print(f"\nERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def check_env() -> None:
    env = ROOT / ".env"
    if not env.exists():
        fail("no .env file. Copy .env.example to .env, set the two Postgres passwords and one LLM "
             "provider key (see the comments in the file), then run this again.")
    from app.config import get_settings

    s = get_settings()
    keys = {"gemini": s.gemini_api_key, "groq": s.groq_api_key, "nim": s.nim_api_key, "ollama": "local"}
    if s.llm_provider not in keys:
        fail(f"LLM_PROVIDER={s.llm_provider!r} is not one of {sorted(keys)}.")
    if not keys[s.llm_provider]:
        fail(f"LLM_PROVIDER={s.llm_provider} but its API key is empty in .env.")
    print(f"LLM provider: {s.llm_provider}")


def wait_for_db(timeout_s: int = 90) -> None:
    import psycopg
    from app.config import get_settings

    dsn = get_settings().admin_dsn
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        try:
            psycopg.connect(dsn, connect_timeout=3).close()
            return
        except psycopg.Error:
            time.sleep(2)
    fail("Postgres did not become ready. Is Docker running? Try `docker compose logs`.")


def seeded() -> bool:
    import psycopg
    from app.config import get_settings

    try:
        with psycopg.connect(get_settings().admin_dsn, connect_timeout=5) as c:
            return c.execute("select count(*) from dw.dim_customer").fetchone()[0] > 0
    except psycopg.Error:
        return False


def main() -> None:
    check_env()
    if shutil.which("docker") is None:
        fail("Docker is not installed or not on PATH.")
    sh(["docker", "compose", "up", "-d"])
    wait_for_db()
    if seeded():
        print("Warehouse already seeded, skipping.")
    else:
        sh([sys.executable, "-m", "db.seed"])

    dist = ROOT / "frontend" / "dist"
    if not dist.exists():
        if shutil.which("npm") is None:
            print("WARNING: Node/npm not found, so the web UI is not built. The API still works "
                  "(and `python -m app.cli` is available).")
        else:
            sh(["npm", "install", "--no-audit", "--no-fund"], cwd=ROOT / "frontend")
            sh(["npm", "run", "build"], cwd=ROOT / "frontend")

    print("\nOpen http://127.0.0.1:8000  (Ctrl+C to stop)\n", flush=True)
    sh([sys.executable, "-m", "uvicorn", "app.api:app", "--host", "127.0.0.1", "--port", "8000"], check=False)


if __name__ == "__main__":
    main()
