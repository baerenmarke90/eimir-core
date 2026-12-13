"""The latest server errors (ServerAdmin monitoring, #101).

The request counters say how many responses failed. A row here says which
route failed, when and with what kind of error, and carries the request id of
the matching log line. It never holds the concrete path, a query string, an
account, a Space, a message text or request content.

Recording is bounded three ways: each API process records at most
``PER_MINUTE`` errors of one minute, rows are dropped after ``RETENTION``, and
the table never keeps more than ``MAX_ROWS``. The counters stay exact.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import MutableMapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from eimir.config import Environment, get_settings
from eimir.db.session import unit_of_work
from eimir.monitoring.models import ServerErrorEvent
from eimir.observability.context import get_request_id

log = logging.getLogger(__name__)

RETENTION = timedelta(days=30)
MAX_ROWS = 5_000
PER_MINUTE = 20
"""How many errors of one minute one API process records."""

_KIND_KEY = "eimir.server_error_kind"
_METHOD_LENGTH = 16
_ROUTE_LENGTH = 255
_KIND_LENGTH = 128
_REQUEST_ID_LENGTH = 64


@dataclass(frozen=True)
class ServerError:
    occurred_at: datetime
    method: str
    route: str | None
    status: int
    error_kind: str | None
    request_id: str | None


class _MinuteLimit:
    """Admit at most ``PER_MINUTE`` errors of one minute in this process."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._minute: datetime | None = None
        self._admitted = 0

    def admit(self, at: datetime) -> bool:
        minute = at.replace(second=0, microsecond=0)
        with self._lock:
            if self._minute != minute:
                self._minute, self._admitted = minute, 0
            if self._admitted >= PER_MINUTE:
                return False
            self._admitted += 1
            return True

    def reset(self) -> None:
        with self._lock:
            self._minute, self._admitted = None, 0


LIMIT = _MinuteLimit()
"""The cap of this API process."""


def note_kind(scope: MutableMapping[str, Any], kind: object) -> None:
    """Remember the problem code of a handled 5xx response for the middleware."""
    scope[_KIND_KEY] = str(kind)


def _route_template(scope: MutableMapping[str, Any]) -> str | None:
    """The matched route as declared (``/items/{item_id}``), never the path."""
    template = getattr(scope.get("route"), "path", None)
    return template[:_ROUTE_LENGTH] if isinstance(template, str) and template else None


def describe(
    scope: MutableMapping[str, Any],
    status: int,
    at: datetime,
    *,
    raised: BaseException | None = None,
    with_route: bool = True,
) -> ServerError:
    """Reduce one failed request to what the operator may see."""
    kind = type(raised).__name__ if raised is not None else scope.get(_KIND_KEY)
    request_id = get_request_id()
    return ServerError(
        occurred_at=at,
        method=str(scope.get("method", ""))[:_METHOD_LENGTH],
        route=_route_template(scope) if with_route else None,
        status=status,
        error_kind=str(kind)[:_KIND_LENGTH] if kind else None,
        request_id=request_id[:_REQUEST_ID_LENGTH] if request_id else None,
    )


def store(session: Session, error: ServerError) -> None:
    session.add(
        ServerErrorEvent(
            occurred_at=error.occurred_at,
            method=error.method,
            route=error.route,
            status=error.status,
            error_kind=error.error_kind,
            request_id=error.request_id,
        )
    )
    session.flush()


def latest(session: Session, since: datetime, limit: int) -> list[ServerErrorEvent]:
    """The newest errors since ``since``, newest first."""
    return list(
        session.execute(
            select(ServerErrorEvent)
            .where(ServerErrorEvent.occurred_at >= since)
            .order_by(ServerErrorEvent.occurred_at.desc(), ServerErrorEvent.id.desc())
            .limit(limit)
        ).scalars()
    )


def prune(session: Session, at: datetime) -> None:
    """Drop rows after 30 days and everything beyond the newest ``MAX_ROWS``."""
    session.execute(delete(ServerErrorEvent).where(ServerErrorEvent.occurred_at < at - RETENTION))
    oldest_kept = session.execute(
        select(ServerErrorEvent.occurred_at)
        .order_by(ServerErrorEvent.occurred_at.desc(), ServerErrorEvent.id.desc())
        .offset(MAX_ROWS - 1)
        .limit(1)
    ).scalar_one_or_none()
    if oldest_kept is not None:
        session.execute(delete(ServerErrorEvent).where(ServerErrorEvent.occurred_at < oldest_kept))


def _store_in_unit_of_work(error: ServerError) -> None:
    try:
        with unit_of_work() as session:
            store(session, error)
    except Exception:
        # Monitoring must never disturb requests; a lost row is acceptable.
        log.warning("server error could not be recorded", exc_info=True)


def _hand_over(error: ServerError) -> None:
    """Write the row off the request path."""
    if get_settings().environment is Environment.TEST:
        # Test clients share one transaction per test; a second connection
        # would only wait on it. ``store`` is tested directly.
        return
    # A daemon thread: nothing (shutdown, a test client, the event loop) ever
    # waits for monitoring.
    threading.Thread(
        target=_store_in_unit_of_work, args=(error,), name="server-error", daemon=True
    ).start()


def observe(
    scope: MutableMapping[str, Any],
    status: int,
    at: datetime,
    *,
    raised: BaseException | None = None,
    with_route: bool = True,
) -> None:
    """Record a finished request when it failed with a server error."""
    if status < 500 or not LIMIT.admit(at):
        return
    _hand_over(describe(scope, status, at, raised=raised, with_route=with_route))
