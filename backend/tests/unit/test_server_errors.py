"""What a failed request leaves for ServerAdmin (#101)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from eimir.monitoring import server_errors
from eimir.observability.context import set_request_id

AT = datetime(2026, 12, 13, 8, 15, 30, tzinfo=UTC)


def _scope(**values: Any) -> dict[str, Any]:
    scope: dict[str, Any] = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/spaces/6f1c/memories/9d2e",
        "query_string": b"token=secret",
        "route": SimpleNamespace(path="/api/v1/spaces/{space_id}/memories/{memory_id}"),
    }
    scope.update(values)
    return scope


@pytest.fixture
def recorded(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[server_errors.ServerError]]:
    errors: list[server_errors.ServerError] = []
    monkeypatch.setattr(server_errors, "_hand_over", errors.append)
    server_errors.LIMIT.reset()
    yield errors
    server_errors.LIMIT.reset()


def test_a_row_names_the_route_template_and_never_the_path() -> None:
    set_request_id("req-123")
    try:
        error = server_errors.describe(_scope(), 500, AT, raised=KeyError("9d2e"))
    finally:
        set_request_id(None)

    assert error == server_errors.ServerError(
        occurred_at=AT,
        method="POST",
        route="/api/v1/spaces/{space_id}/memories/{memory_id}",
        status=500,
        error_kind="KeyError",
        request_id="req-123",
    )
    assert "6f1c" not in repr(error) and "9d2e" not in repr(error) and "secret" not in repr(error)


def test_a_handled_error_carries_its_problem_code() -> None:
    scope = _scope()
    server_errors.note_kind(scope, "MEDIA_STORE_UNAVAILABLE")

    assert server_errors.describe(scope, 503, AT).error_kind == "MEDIA_STORE_UNAVAILABLE"


def test_a_request_without_a_matched_route_has_no_route() -> None:
    error = server_errors.describe(_scope(route=None), 500, AT)

    assert error.route is None
    assert error.error_kind is None
    assert error.request_id is None


def test_a_route_kept_out_of_the_access_log_is_recorded_without_it() -> None:
    assert server_errors.describe(_scope(), 500, AT, with_route=False).route is None


def test_long_values_are_cut_to_the_column_lengths() -> None:
    scope = _scope(method="M" * 40, route=SimpleNamespace(path="/" + "r" * 400))
    server_errors.note_kind(scope, "K" * 400)

    error = server_errors.describe(scope, 500, AT)

    assert (len(error.method), len(error.route or ""), len(error.error_kind or "")) == (
        16,
        255,
        128,
    )


def test_only_server_errors_are_recorded(recorded: list[server_errors.ServerError]) -> None:
    for status in (200, 404, 422, 499):
        server_errors.observe(_scope(), status, AT)
    server_errors.observe(_scope(), 500, AT)
    server_errors.observe(_scope(), 503, AT)

    assert [error.status for error in recorded] == [500, 503]


def test_one_process_records_a_bounded_number_per_minute(
    recorded: list[server_errors.ServerError],
) -> None:
    for _ in range(server_errors.PER_MINUTE + 15):
        server_errors.observe(_scope(), 500, AT)
    assert len(recorded) == server_errors.PER_MINUTE

    server_errors.observe(_scope(), 500, AT + timedelta(minutes=1))
    assert len(recorded) == server_errors.PER_MINUTE + 1
