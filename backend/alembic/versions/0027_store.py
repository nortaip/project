"""Mağaza modulu: şirkətlər, məhsullar, sifarişlər, şirkət balansı.
Ətraflı: db/store.sql.

Revision ID: 0027
"""
from pathlib import Path

from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "store.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    pass
