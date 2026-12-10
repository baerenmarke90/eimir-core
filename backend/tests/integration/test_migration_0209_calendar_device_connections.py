"""Migration 0209 allows on-device calendar connections (#55) and is reversible."""

from __future__ import annotations

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import text

from eimir.db.base import Base
from tests.conftest import requires_database

pytestmark = [pytest.mark.integration, requires_database]

_DEFINITION = text(
    "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
    "WHERE conrelid = 'calendar_connections'::regclass AND conname = :name"
).bindparams(name="ck_calendar_connections_provider_is_known")


def test_device_provider_is_allowed_only_after_the_upgrade(session):  # type: ignore[no-untyped-def]
    migration = ScriptDirectory.from_config(Config("alembic.ini")).get_revision("0209").module
    context = MigrationContext.configure(
        session.connection(), opts={"target_metadata": Base.metadata}
    )
    with Operations.context(context):
        migration.downgrade()
        assert "DEVICE" not in session.execute(_DEFINITION).scalar_one()
        migration.upgrade()
    definition = session.execute(_DEFINITION).scalar_one()
    assert "'DEVICE'" in definition
    assert "'CALDAV'" in definition
    assert "'GOOGLE'" in definition
