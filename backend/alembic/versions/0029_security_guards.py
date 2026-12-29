"""Sütun qoruyucuları (sifariş, briqada, tapşırıq, profil) — klient REST-dən
pul/status sütunlarını dəyişə bilməsin. Ətraflı: db/security_guards.sql.

Revision ID: 0029
"""
from pathlib import Path

from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None

_SQL = Path(__file__).resolve().parents[2] / "db" / "security_guards.sql"


def upgrade() -> None:
    op.execute(_SQL.read_text())


def downgrade() -> None:
    for trig, table in (
        ("ellit_guard_opportunity_columns", "opportunities"),
        ("ellit_guard_brigade_columns", "brigades"),
        ("ellit_block_brigade_delete_with_balance", "brigades"),
        ("ellit_guard_brigade_assignment_columns", "brigade_assignments"),
        ("ellit_guard_brigade_member_columns", "brigade_members"),
    ):
        op.execute(f"drop trigger if exists {trig} on public.{table}")
