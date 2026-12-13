"""Recording, listing and pruning the latest server errors (#101)."""

from __future__ import annotations

from datetime import timedelta

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from eimir.core.clock import now
from eimir.core.errors import ServiceUnavailableError
from eimir.monitoring import history, server_errors
from eimir.monitoring.models import ServerErrorEvent
from tests.conftest import requires_database

pytestmark = [pytest.mark.integration, requires_database]

PREFIX = "/api/v1/server-error-probe"


def _error(at, **values) -> server_errors.ServerError:  # type: ignore[no-untyped-def]
    row = {
        "occurred_at": at,
        "method": "GET",
        "route": "/api/v1/things/{thing_id}",
        "status": 500,
        "error_kind": "RuntimeError",
        "request_id": "req-1",
    }
    row.update(values)
    return server_errors.ServerError(**row)


def _count(session: Session) -> int:
    return int(session.execute(select(func.count()).select_from(ServerErrorEvent)).scalar_one())


@pytest.fixture
def probe(client, monkeypatch):  # type: ignore[no-untyped-def]
    """Three failing routes on the application, and what the middleware recorded."""
    recorded: list[server_errors.ServerError] = []
    monkeypatch.setattr(server_errors, "_hand_over", recorded.append)
    server_errors.LIMIT.reset()

    def unhandled(item_id: str) -> None:
        raise RuntimeError(f"secret detail about {item_id}")

    def unavailable(item_id: str) -> None:
        raise ServiceUnavailableError(f"store down for {item_id}", "PROBE_STORE_UNAVAILABLE")

    def framework(item_id: str) -> None:
        raise HTTPException(status_code=502, detail=f"upstream failed for {item_id}")

    def missing(item_id: str) -> None:
        raise HTTPException(status_code=404, detail="no such item")

    app = client.app
    before = list(app.router.routes)
    app.add_api_route(PREFIX + "/unhandled/{item_id}", unhandled, methods=["GET"])
    app.add_api_route(PREFIX + "/unavailable/{item_id}", unavailable, methods=["POST"])
    app.add_api_route(PREFIX + "/framework/{item_id}", framework, methods=["GET"])
    app.add_api_route(PREFIX + "/missing/{item_id}", missing, methods=["GET"])
    try:
        yield client, recorded
    finally:
        app.router.routes[:] = before
        server_errors.LIMIT.reset()


def test_an_unhandled_error_leaves_route_kind_and_request_id(probe) -> None:  # type: ignore[no-untyped-def]
    client, recorded = probe

    response = client.get(PREFIX + "/unhandled/4711?token=abc", headers={"X-Request-ID": "req-42"})

    assert response.status_code == 500
    [error] = recorded
    assert error.method == "GET"
    assert error.route == PREFIX + "/unhandled/{item_id}"
    assert error.status == 500
    assert error.error_kind == "RuntimeError"
    assert error.request_id == "req-42"
    assert "4711" not in repr(error) and "abc" not in repr(error) and "secret" not in repr(error)


def test_a_handled_server_error_leaves_its_problem_code(probe) -> None:  # type: ignore[no-untyped-def]
    client, recorded = probe

    assert client.post(PREFIX + "/unavailable/4711").status_code == 503
    assert client.get(PREFIX + "/framework/4711").status_code == 502

    assert [(error.method, error.status, error.error_kind) for error in recorded] == [
        ("POST", 503, "PROBE_STORE_UNAVAILABLE"),
        ("GET", 502, "HTTP_502"),
    ]
    assert recorded[0].route == PREFIX + "/unavailable/{item_id}"


def test_client_errors_and_health_probes_leave_nothing(probe) -> None:  # type: ignore[no-untyped-def]
    client, recorded = probe

    assert client.get(PREFIX + "/missing/4711").status_code == 404
    assert client.get("/api/v1/no-such-route").status_code == 404
    client.get("/api/v1/health")

    assert recorded == []


def test_store_and_latest_return_the_newest_first(session: Session) -> None:
    at = now()
    server_errors.store(session, _error(at - timedelta(hours=30), request_id="old"))
    server_errors.store(session, _error(at - timedelta(hours=2), request_id="earlier"))
    server_errors.store(
        session, _error(at - timedelta(minutes=5), request_id="latest", route=None, error_kind=None)
    )
    session.expire_all()

    day = server_errors.latest(session, at - timedelta(hours=24), 50)
    assert [row.request_id for row in day] == ["latest", "earlier"]
    assert day[0].route is None and day[0].error_kind is None
    assert [
        row.request_id for row in server_errors.latest(session, at - timedelta(days=30), 1)
    ] == ["latest"]


def test_prune_drops_old_rows_and_keeps_a_bounded_number(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    at = now()
    server_errors.store(session, _error(at - timedelta(days=31), request_id="too-old"))
    for minutes in range(6):
        server_errors.store(
            session, _error(at - timedelta(minutes=minutes), request_id=f"recent-{minutes}")
        )

    history.prune(session, at)
    assert _count(session) == 6

    monkeypatch.setattr(server_errors, "MAX_ROWS", 4)
    history.prune(session, at)
    session.expire_all()

    kept = server_errors.latest(session, at - timedelta(days=30), 50)
    assert [row.request_id for row in kept] == ["recent-0", "recent-1", "recent-2", "recent-3"]


def test_the_table_holds_no_column_for_a_path_an_account_or_a_space(session: Session) -> None:
    columns = set(
        session.execute(
            text(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_name = 'server_error_events'"
            )
        ).scalars()
    )

    assert columns == {
        "id",
        "occurred_at",
        "method",
        "route",
        "status",
        "error_kind",
        "request_id",
    }
