"""Yeni sifariş bildirişi sifarişin yaranmasını bloklamasın.
Ətraflı: db/order_create_fix.sql.

Revision ID: 0021
"""
from pathlib import Path

from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "order_create_fix.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    pass
