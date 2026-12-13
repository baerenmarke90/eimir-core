"""Migration 0212 adds the table of the latest server errors."""

from __future__ import annotations

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from eimir.core.clock import now
from eimir.db.base import Base
from eimir.monitoring import server_errors
from tests.conftest import requires_database

pytestmark = [pytest.mark.integration, requires_database]


def _migrate(session: Session, step: str) -> None:
    migration = ScriptDirectory.from_config(Config("alembic.ini")).get_revision("0212").module
    context = MigrationContext.configure(
        session.connection(), opts={"target_metadata": Base.metadata}
    )
    session.flush()
    with Operations.context(context):
        getattr(migration, step)()
    session.expire_all()


def _tables(session: Session) -> set[str]:
    return set(
        session.execute(
            text("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
        ).scalars()
    )


def _error() -> server_errors.ServerError:
    return server_errors.ServerError(
        occurred_at=now(),
        method="GET",
        route="/api/v1/things/{thing_id}",
        status=500,
        error_kind="RuntimeError",
        request_id="req-1",
    )


def test_downgrade_and_upgrade_round_trip_to_an_empty_table(session: Session) -> None:
    server_errors.store(session, _error())

    _migrate(session, "downgrade")
    assert "server_error_events" not in _tables(session)

    _migrate(session, "upgrade")
    assert "server_error_events" in _tables(session)
    assert server_errors.latest(session, now().replace(year=2000), 10) == []

    server_errors.store(session, _error())
    [row] = server_errors.latest(session, now().replace(year=2000), 10)
    assert (row.method, row.status, row.request_id) == ("GET", 500, "req-1")


def test_an_error_needs_a_time_a_method_and_a_status(session: Session) -> None:
    for column in ("occurred_at", "method", "status"):
        values = {"occurred_at": "now()", "method": "'GET'", "status": "500"}
        values[column] = "NULL"
        with pytest.raises(IntegrityError), session.begin_nested():
            session.execute(
                text(
                    "INSERT INTO server_error_events (id, occurred_at, method, status) "
                    f"VALUES (gen_random_uuid(), {values['occurred_at']}, {values['method']}, "
                    f"{values['status']})"
                )
            )
