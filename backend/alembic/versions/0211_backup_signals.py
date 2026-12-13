"""Backup signals: the last success each backup job reported (#99).

eimir. makes no backups itself, so until now ServerAdmin could only say that it
knew of none. A backup job records each success in ``backup_signals`` with one
SQL statement; the row holds the job's own name and a time. The table starts
empty: an instance without a reporting job reads as before.

Revision ID: 0211
Revises: 0210
"""

import sqlalchemy as sa
from alembic import op

revision = "0211"
down_revision = "0210"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "backup_signals",
        sa.Column("source", sa.String(64), primary_key=True),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("backup_signals")
