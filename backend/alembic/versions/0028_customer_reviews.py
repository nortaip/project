"""Usta → müştəri rəyi (provider_reviews-dan ayrı).
Ətraflı: db/customer_reviews.sql.

Revision ID: 0028
"""
from pathlib import Path

from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "customer_reviews.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    op.execute("drop table if exists public.customer_reviews")
