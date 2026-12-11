"""Emailed one-time codes for recent authentication.

Accounts that sign in only with an email link or a passkey confirm a high-risk
action (Account deletion) with a code sent to their verified primary address.
``recent_auth_email_codes`` holds the hashed code bound to one Account, one
DeviceSession and one purpose. The grant method ``EMAIL_CODE`` joins the
allowed methods.

Revision ID: 0207
Revises: 0206
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0207"
down_revision = "0206"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.create_table(
        "recent_auth_email_codes",
        sa.Column("id", UUID, nullable=False),
        sa.Column("account_id", UUID, nullable=False),
        sa.Column("device_session_id", UUID, nullable=False),
        sa.Column("purpose", sa.String(length=64), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["device_session_id"], ["device_sessions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_recent_auth_email_codes_expires_at",
        "recent_auth_email_codes",
        ["expires_at"],
        unique=False,
    )
    op.create_index(
        "ix_recent_auth_email_codes_context",
        "recent_auth_email_codes",
        ["account_id", "device_session_id"],
        unique=False,
    )
    op.drop_constraint("method_known", "recent_auth_grants", type_="check")
    op.create_check_constraint(
        "method_known",
        "recent_auth_grants",
        "method IN ('LOCAL_PASSWORD', 'PASSKEY', 'OIDC', 'EMAIL_CODE')",
    )


def downgrade() -> None:
    op.execute("DELETE FROM recent_auth_grants WHERE method = 'EMAIL_CODE'")
    op.drop_constraint("method_known", "recent_auth_grants", type_="check")
    op.create_check_constraint(
        "method_known",
        "recent_auth_grants",
        "method IN ('LOCAL_PASSWORD', 'PASSKEY', 'OIDC')",
    )
    op.drop_index("ix_recent_auth_email_codes_context", table_name="recent_auth_email_codes")
    op.drop_index("ix_recent_auth_email_codes_expires_at", table_name="recent_auth_email_codes")
    op.drop_table("recent_auth_email_codes")
