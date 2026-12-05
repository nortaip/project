"""Alt xidmət seçimində hazırda aktiv (onlayn) ustalar.
Ətraflı: db/active_providers.sql.

Revision ID: 0026
"""
from pathlib import Path

from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "active_providers.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    pass
