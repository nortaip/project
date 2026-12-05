"""Çat iki tərəfli bağlanır (ləğv / tamamlanmış sifariş); usta bir neçə planlı
iş götürə bilər, amma eyni anda birini icra edir. Ətraflı: db/order_flow_fixes.sql.

Revision ID: 0024
"""
from pathlib import Path

from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "order_flow_fixes.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    pass
