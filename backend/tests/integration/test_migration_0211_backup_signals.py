"""Migration 0211 adds the backup signals a backup job reports its successes to."""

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
from eimir.monitoring.status import RECORD_BACKUP_SQL, last_backup_at
from tests.conftest import requires_database

pytestmark = [pytest.mark.integration, requires_database]


def _migrate(session: Session, step: str) -> None:
    migration = ScriptDirectory.from_config(Config("alembic.ini")).get_revision("0211").module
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


def test_downgrade_and_upgrade_round_trip_to_an_empty_table(session: Session) -> None:
    session.execute(text(RECORD_BACKUP_SQL), {"source": "nightly"})

    _migrate(session, "downgrade")
    assert "backup_signals" not in _tables(session)

    _migrate(session, "upgrade")
    assert "backup_signals" in _tables(session)
    assert last_backup_at(session) is None


def test_a_job_reports_again_into_its_own_row(session: Session) -> None:
    _migrate(session, "downgrade")
    _migrate(session, "upgrade")

    session.execute(text(RECORD_BACKUP_SQL), {"source": "nightly"})
    session.execute(text("UPDATE backup_signals SET last_success_at = now() - interval '2 days'"))
    session.execute(text(RECORD_BACKUP_SQL), {"source": "nightly"})
    session.execute(text(RECORD_BACKUP_SQL), {"source": "weekly-offsite"})

    rows = session.execute(text("SELECT source FROM backup_signals ORDER BY source")).scalars()
    assert list(rows) == ["nightly", "weekly-offsite"]
    reported = last_backup_at(session)
    assert reported is not None and abs((now() - reported).total_seconds()) < 300


def test_a_report_needs_a_time(session: Session) -> None:
    with pytest.raises(IntegrityError), session.begin_nested():
        session.execute(
            text("INSERT INTO backup_signals (source, last_success_at) VALUES ('nightly', NULL)")
        )
