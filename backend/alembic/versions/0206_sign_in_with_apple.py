"""Sign in with Apple as a second external sign-in provider.

- ``oidc_auth_requests`` and ``recent_auth_oidc`` record the native client ID
  when the iOS app obtains the authorization code itself (the Apple sheet).
- ``oidc_auth_requests`` keeps the name Apple sends once, beside the code, for
  the lifetime of the request.
- ``oidc_provider_grants`` holds the encrypted provider refresh token that is
  needed to revoke the authorization at Apple when the identity is unlinked or
  the Account is deleted (App Store Review Guideline 5.1.1(v)).

Revision ID: 0206
Revises: 0205
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0206"
down_revision = "0205"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "oidc_auth_requests", sa.Column("native_client_id", sa.String(length=256), nullable=True)
    )
    op.add_column(
        "oidc_auth_requests",
        sa.Column("provider_display_name", sa.String(length=200), nullable=True),
    )
    op.add_column(
        "recent_auth_oidc", sa.Column("native_client_id", sa.String(length=256), nullable=True)
    )
    op.create_table(
        "oidc_provider_grants",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("identity_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("connection_id", sa.String(length=64), nullable=False),
        sa.Column("client_id", sa.String(length=256), nullable=False),
        sa.Column("crypto_version", sa.SmallInteger(), server_default=sa.text("0"), nullable=False),
        sa.Column("payload", postgresql.JSONB(none_as_null=True), nullable=False),
        sa.Column(
            "revocation_attempts", sa.SmallInteger(), server_default=sa.text("0"), nullable=False
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "crypto_version >= 0",
            name=op.f("ck_oidc_provider_grants_crypto_version_is_non_negative"),
        ),
        sa.ForeignKeyConstraint(
            ["identity_id"],
            ["auth_identities.id"],
            name=op.f("fk_oidc_provider_grants_identity_id_auth_identities"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_oidc_provider_grants")),
        sa.UniqueConstraint("identity_id", name="uq_oidc_provider_grants_identity_id"),
    )
    op.create_index(
        "ix_oidc_provider_grants_pending",
        "oidc_provider_grants",
        ["created_at"],
        unique=False,
        postgresql_where=sa.text("identity_id IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_oidc_provider_grants_pending", table_name="oidc_provider_grants")
    op.drop_table("oidc_provider_grants")
    op.drop_column("recent_auth_oidc", "native_client_id")
    op.drop_column("oidc_auth_requests", "provider_display_name")
    op.drop_column("oidc_auth_requests", "native_client_id")
