"""Server error events: the latest failed requests for ServerAdmin (#101).

The monitoring tables counted server errors without saying which requests
failed. ``server_error_events`` holds one row per recorded 5xx response: time,
method, route template, status, error kind and the request id of the matching
log line. No path, account, Space or content. The table starts empty.

Revision ID: 0212
Revises: 0211
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0212"
down_revision = "0211"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "server_error_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("method", sa.String(16), nullable=False),
        sa.Column("route", sa.String(255), nullable=True),
        sa.Column("status", sa.Integer(), nullable=False),
        sa.Column("error_kind", sa.String(128), nullable=True),
        sa.Column("request_id", sa.String(64), nullable=True),
    )
    op.create_index("ix_server_error_events_occurred_at", "server_error_events", ["occurred_at"])


def downgrade() -> None:
    op.drop_index("ix_server_error_events_occurred_at", table_name="server_error_events")
    op.drop_table("server_error_events")
