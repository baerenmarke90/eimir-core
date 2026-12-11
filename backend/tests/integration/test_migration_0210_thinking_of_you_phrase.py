"""Migration 0210 adds the optional Thinking-of-You phrase and keeps every signal."""

from __future__ import annotations

from uuid import UUID, uuid4

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from eimir.db.base import Base
from eimir.engagement.models import Notification, NotificationKind, ThinkingOfYouRequest
from eimir.relationship import service as relationship_service
from tests.conftest import make_account, make_space, requires_database

pytestmark = [pytest.mark.integration, requires_database]


def _migrate(session: Session, step: str) -> None:
    migration = ScriptDirectory.from_config(Config("alembic.ini")).get_revision("0210").module
    context = MigrationContext.configure(
        session.connection(), opts={"target_metadata": Base.metadata}
    )
    session.flush()
    with Operations.context(context):
        getattr(migration, step)()
    session.expire_all()


def _columns(session: Session, table: str) -> set[str]:
    return set(
        session.execute(
            text("SELECT column_name FROM information_schema.columns WHERE table_name = :table"),
            {"table": table},
        ).scalars()
    )


def _count(session: Session, table: str, row_id: UUID) -> int:
    return session.execute(
        text(f"SELECT count(*) FROM {table} WHERE id = :id"), {"id": row_id}
    ).scalar_one()


@pytest.fixture
def signal(session: Session) -> tuple[UUID, UUID]:
    anna, ben = make_account(session, "Anna"), make_account(session, "Ben")
    space = make_space(session, anna)
    relationship_service.add_member(session, space.id, ben)
    session.flush()
    event_id = uuid4()
    request = ThinkingOfYouRequest(
        space_id=space.id,
        sender_account_id=anna.id,
        recipient_account_id=ben.id,
        client_request_id=uuid4(),
        source_event_id=event_id,
    )
    notice = Notification(
        space_id=space.id,
        recipient_account_id=ben.id,
        source_event_id=event_id,
        kind=NotificationKind.THINKING_OF_YOU.value,
        actor_id=anna.id,
    )
    session.add_all([request, notice])
    session.flush()
    return request.id, notice.id


def test_both_directions_keep_existing_signals(session: Session, signal: tuple[UUID, UUID]) -> None:
    request_id, notice_id = signal
    _migrate(session, "downgrade")
    assert "phrase" not in _columns(session, "thinking_of_you_requests")
    assert "phrase" not in _columns(session, "notifications")
    assert _count(session, "thinking_of_you_requests", request_id) == 1
    assert _count(session, "notifications", notice_id) == 1

    _migrate(session, "upgrade")
    assert "phrase" in _columns(session, "thinking_of_you_requests")
    assert "phrase" in _columns(session, "notifications")
    request = session.get(ThinkingOfYouRequest, request_id)
    notice = session.get(Notification, notice_id)
    assert request is not None and request.phrase is None
    assert notice is not None and notice.phrase is None


def test_only_closed_codes_and_only_on_thinking_notices_are_accepted(
    session: Session, signal: tuple[UUID, UUID]
) -> None:
    request_id, notice_id = signal
    _migrate(session, "downgrade")
    _migrate(session, "upgrade")

    session.execute(
        text("UPDATE thinking_of_you_requests SET phrase = 'HUG' WHERE id = :id"),
        {"id": request_id},
    )
    session.execute(
        text("UPDATE notifications SET phrase = 'HUG' WHERE id = :id"), {"id": notice_id}
    )
    rejected = (
        ("UPDATE thinking_of_you_requests SET phrase = 'Free text' WHERE id = :id", request_id),
        ("UPDATE notifications SET phrase = 'Free text' WHERE id = :id", notice_id),
        ("UPDATE notifications SET kind = 'PARTNER_KISS' WHERE id = :id", notice_id),
    )
    for statement, row_id in rejected:
        with pytest.raises(IntegrityError), session.begin_nested():
            session.execute(text(statement), {"id": row_id})
