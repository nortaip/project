"""Toplu mesajlar (broadcasts) — admin panel → Toplu mesaj.
Ətraflı: db/broadcasts.sql.

Revision ID: 0020
"""
from pathlib import Path

from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "broadcasts.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    op.execute("drop table if exists public.broadcasts")
