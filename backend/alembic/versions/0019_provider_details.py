"""Ustanın ətraflı məlumatı: "Xidmətlərim haqqında" mətni və müraciətdəki
əlaqə telefonu.

  * profiles.about           — ustanın öz işini sərbəst təsviri (müştəri və
                               admin görür, usta istənilən vaxt dəyişir);
  * provider_requests.about  — müraciətdə yazılan təsvir (təsdiqdə profilə keçir);
  * provider_requests.phone  — müraciətdəki əlaqə telefonu (Google/Apple ilə
                               girənlərdə profildə telefon olmur).

Revision ID: 0019
"""
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "alter table public.profiles add column if not exists about text;"
        " alter table public.provider_requests add column if not exists about text;"
        " alter table public.provider_requests add column if not exists phone text;"
    )


def downgrade() -> None:
    op.execute(
        "alter table public.provider_requests drop column if exists phone;"
        " alter table public.provider_requests drop column if exists about;"
        " alter table public.profiles drop column if exists about;"
    )
