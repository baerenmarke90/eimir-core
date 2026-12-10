"""On-device calendar connections for the iOS app (#55).

The iPhone writes the Space's Plans into a calendar on the device through
EventKit. Its ``calendar_connections`` row has the provider ``DEVICE`` and no
credentials; the protected payload holds only the hash of a key the device
keeps.

Revision ID: 0208
Revises: 0207
"""

from __future__ import annotations

from alembic import op

revision = "0208"
down_revision = "0207"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("provider_is_known", "calendar_connections", type_="check")
    op.create_check_constraint(
        "provider_is_known", "calendar_connections", "provider IN ('CALDAV', 'GOOGLE', 'DEVICE')"
    )


def downgrade() -> None:
    # Device targets and their links go with the connections (ON DELETE CASCADE).
    op.execute("DELETE FROM calendar_connections WHERE provider = 'DEVICE'")
    op.drop_constraint("provider_is_known", "calendar_connections", type_="check")
    op.create_check_constraint(
        "provider_is_known", "calendar_connections", "provider IN ('CALDAV', 'GOOGLE')"
    )
