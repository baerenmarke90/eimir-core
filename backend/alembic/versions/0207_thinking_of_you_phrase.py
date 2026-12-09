"""An optional curated phrase on Thinking-of-You (#43).

- ``thinking_of_you_requests.phrase`` keeps the closed phrase code the sender
  chose. It belongs to the request identity, so an idempotent replay can tell a
  repeated request from a reused identity.
- ``notifications.phrase`` carries that code to the recipient's notice, and to
  its encrypted device preview. Only a Thinking-of-You notice may hold one.

Both columns are nullable and additive: existing rows and older clients keep
the phrase-free signal. The codes are a closed set and never free text.

Revision ID: 0207
Revises: 0206
"""

import sqlalchemy as sa
from alembic import op

revision = "0207"
down_revision = "0206"
branch_labels = None
depends_on = None

# The shipped codes at this revision; a later code needs its own migration.
_PHRASES = "'MISS_YOU', 'GRATEFUL', 'PROUD', 'LOOKING_FORWARD', 'HUG'"


def upgrade() -> None:
    op.add_column("thinking_of_you_requests", sa.Column("phrase", sa.String(32), nullable=True))
    op.create_check_constraint(
        op.f("ck_thinking_of_you_requests_thinking_phrase_allowed"),
        "thinking_of_you_requests",
        f"phrase IS NULL OR phrase IN ({_PHRASES})",
    )
    op.add_column("notifications", sa.Column("phrase", sa.String(32), nullable=True))
    op.create_check_constraint(
        op.f("ck_notifications_notification_phrase_allowed"),
        "notifications",
        f"phrase IS NULL OR (kind = 'THINKING_OF_YOU' AND phrase IN ({_PHRASES}))",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_notifications_notification_phrase_allowed"), "notifications", type_="check"
    )
    op.drop_column("notifications", "phrase")
    op.drop_constraint(
        op.f("ck_thinking_of_you_requests_thinking_phrase_allowed"),
        "thinking_of_you_requests",
        type_="check",
    )
    op.drop_column("thinking_of_you_requests", "phrase")
