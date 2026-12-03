"""Sifariş çatı: təklif rədd ediləndən / sifariş bağlanandan sonra usta yaza
bilmir; söhbət və mesaj cədvəllərində klient hüquqları daraldılır.
Ətraflı: db/chat_lock.sql.

Revision ID: 0022
"""
from pathlib import Path

from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "chat_lock.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    pass
