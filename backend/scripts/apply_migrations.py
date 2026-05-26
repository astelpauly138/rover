"""Apply SQL migrations directly when the Supabase SQL Editor is unavailable.

Usage:
    # 1. Set the direct Postgres URL (Dashboard → Settings → Database → URI)
    $env:DATABASE_URL = "postgresql://postgres.xxx:pw@aws-0-xx.pooler.supabase.com:5432/postgres"

    # 2. Apply all migrations, or a specific one
    python backend/scripts/apply_migrations.py                  # all in order
    python backend/scripts/apply_migrations.py 0015 0016        # just these
    python backend/scripts/apply_migrations.py path/to/file.sql # ad-hoc file

Migrations are run in a single transaction per file. They're idempotent
(CREATE OR REPLACE, IF NOT EXISTS), so re-running is safe.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg

REPO_ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS_DIR = REPO_ROOT / "supabase" / "migrations"


def resolve_targets(args: list[str]) -> list[Path]:
    """Resolve CLI args to a list of .sql files in execution order."""
    if not args:
        return sorted(MIGRATIONS_DIR.glob("*.sql"))

    out: list[Path] = []
    for a in args:
        p = Path(a)
        if p.is_file():
            out.append(p)
            continue
        # Treat as a prefix (e.g. "0015") and match against the migrations dir.
        matches = sorted(MIGRATIONS_DIR.glob(f"{a}*.sql"))
        if not matches:
            raise SystemExit(f"No migration found for: {a}")
        out.extend(matches)
    return out


def apply(conn: psycopg.Connection, path: Path) -> None:
    sql = path.read_text(encoding="utf-8")
    print(f"\n=== Applying {path.name} ({len(sql):,} chars) ===")
    with conn.cursor() as cur:
        cur.execute(sql)
    conn.commit()
    print(f"✓ {path.name} applied")


def main() -> int:
    url = os.environ.get("DATABASE_URL")
    if not url:
        print("ERROR: set DATABASE_URL to your Supabase Postgres URI first.", file=sys.stderr)
        return 1

    targets = resolve_targets(sys.argv[1:])
    if not targets:
        print("No migration files found.", file=sys.stderr)
        return 1

    print(f"Connecting to {url.split('@')[-1]} ...")
    with psycopg.connect(url, autocommit=False) as conn:
        for path in targets:
            try:
                apply(conn, path)
            except Exception as exc:
                conn.rollback()
                print(f"✗ {path.name} FAILED: {exc}", file=sys.stderr)
                return 2
    print("\nAll done.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
