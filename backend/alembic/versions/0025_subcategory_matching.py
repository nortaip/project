"""Usta alt kateqoriyalar üzrə ixtisaslaşır; alt növlər üzrə usta sayı.
Ətraflı: db/subcategory_matching.sql.

Revision ID: 0025
"""
from pathlib import Path

from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "subcategory_matching.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    pass
