"""Admin "Sifariş təsdiqi" növbəsi: təsdiq gözləyən heç bir iş gizlənmir;
admin rəddi işi ustaya qaytarır. Ətraflı: db/review_queue_fix.sql.

Revision ID: 0023
"""
from pathlib import Path

from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "review_queue_fix.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    pass
