"""Watchlist as a kind of a Collection (#42).

Existing lists keep their kind. The downgrade turns watchlists into generic
lists, which is how every reader that does not know the kind treats them anyway.

Revision ID: 0208
Revises: 0207
"""

from alembic import op

revision = "0208"
down_revision = "0207"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("kind_is_known", "collections", type_="check")
    op.create_check_constraint(
        "kind_is_known",
        "collections",
        "kind IN ('GENERIC', 'SHOPPING', 'TODO', 'PACKING', 'WATCHLIST')",
    )


def downgrade() -> None:
    op.execute("UPDATE collections SET kind = 'GENERIC' WHERE kind = 'WATCHLIST'")
    op.drop_constraint("kind_is_known", "collections", type_="check")
    op.create_check_constraint(
        "kind_is_known", "collections", "kind IN ('GENERIC', 'SHOPPING', 'TODO', 'PACKING')"
    )
