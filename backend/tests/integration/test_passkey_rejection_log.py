"""The server log names why a passkey ceremony was rejected (#78).

Every rejection keeps the one privacy-safe answer to the client. Only the log
line gains a stable reason code, so an operator can tell an unexpected origin
from a bad signature without reading the container's environment.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Iterator
from typing import Any

import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy.orm import Session

from eimir.auth import passkeys
from eimir.auth.passkeys import PasskeyRejectionReason
from eimir.core.clock import now
from eimir.observability.formatting import JsonLogFormatter
from tests.conftest import auth, make_account, requires_database, sign_in
from tests.support.authenticator import VirtualAuthenticator, b64url

pytestmark = [pytest.mark.integration, requires_database]

REGISTRATION_START = "/api/v1/auth/passkeys/registration/start"
REGISTRATION_FINISH = "/api/v1/auth/passkeys/registration/finish"
AUTHENTICATION_START = "/api/v1/auth/passkeys/authentication/start"
AUTHENTICATION_FINISH = "/api/v1/auth/passkeys/authentication/finish"
STEP_UP_START = "/api/v1/auth/recent-authentication/account-deletion/passkeys/start"
STEP_UP_FINISH = "/api/v1/auth/recent-authentication/account-deletion/passkeys/finish"

REGISTRATION_REJECTED = "passkey registration rejected"
AUTHENTICATION_REJECTED = "passkey authentication rejected"
STEP_UP_REJECTED = "passkey recent authentication rejected"

CEREMONY_INVALID = {
    "type": "validation_error",
    "title": "Invalid request",
    "status": 422,
    "detail": "This passkey ceremony is no longer valid.",
    "code": "PASSKEY_CEREMONY_INVALID",
}

# The origin a native Android ceremony reports: the hash of the app's signing certificate.
# Derived at run time, as the app's own value is; a literal would read like a key.
UNLISTED_APP_ORIGIN = "android:apk-key-hash:" + b64url(
    hashlib.sha256(b"a signing certificate the server does not list").digest()
)


class _Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.records: list[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)


@pytest.fixture
def rejections() -> Iterator[list[logging.LogRecord]]:
    """Collect the records of the passkey logger, whatever earlier tests did to logging.

    A migration test that runs Alembic in this process disables every logger that
    exists by then (``fileConfig`` in ``alembic/env.py``), so the logger is switched
    on for the test and put back afterwards.
    """
    logger = logging.getLogger(passkeys.__name__)
    capture = _Capture()
    previous_level, previously_disabled = logger.level, logger.disabled
    logger.addHandler(capture)
    logger.setLevel(logging.DEBUG)
    logger.disabled = False
    try:
        yield capture.records
    finally:
        logger.removeHandler(capture)
        logger.setLevel(previous_level)
        logger.disabled = previously_disabled


@pytest.fixture
def authenticator() -> VirtualAuthenticator:
    return VirtualAuthenticator()


@pytest.fixture
def owner(session: Session) -> dict[str, Any]:
    account = make_account(session, "Passkey Owner")
    session.flush()
    return {"account": account, "headers": auth(sign_in(session, account))}


def _register(
    client: TestClient, owner: dict[str, Any], authenticator: VirtualAuthenticator, **extra: Any
) -> Response:
    options = client.post(REGISTRATION_START, headers=owner["headers"]).json()
    return client.post(
        REGISTRATION_FINISH,
        json={"credential": authenticator.register(options, **extra)},
        headers=owner["headers"],
    )


def _authenticate(
    client: TestClient, authenticator: VirtualAuthenticator, **extra: Any
) -> Response:
    options = client.post(AUTHENTICATION_START).json()
    return client.post(
        AUTHENTICATION_FINISH,
        json={"credential": authenticator.authenticate(options, **extra)},
    )


def _step_up(
    client: TestClient, owner: dict[str, Any], authenticator: VirtualAuthenticator, **extra: Any
) -> Response:
    options = client.post(STEP_UP_START, headers=owner["headers"]).json()
    return client.post(
        STEP_UP_FINISH,
        json={"credential": authenticator.authenticate(options, **extra)},
        headers=owner["headers"],
    )


def _only_rejection(records: list[logging.LogRecord], message: str) -> logging.LogRecord:
    """Return the single rejection line of one ceremony."""
    rejected = [record for record in records if record.getMessage().endswith(" rejected")]
    assert [record.getMessage() for record in rejected] == [message]
    return rejected[0]


def _logged_fields(record: logging.LogRecord) -> dict[str, Any]:
    """The fields an operator reads in the structured production log line."""
    fields: dict[str, Any] = json.loads(JsonLogFormatter().format(record)).get("extra", {})
    # The text formatter of the test run annotates the shared record with its own
    # request tag. The JSON formatter of production never sets it.
    fields.pop("context_tag", None)
    return fields


def _assert_unchanged_rejection(response: Response) -> None:
    assert response.status_code == 422
    assert response.json() == CEREMONY_INVALID


class TestRegistrationRejection:
    def test_unexpected_origin_is_named_with_the_reported_origin(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        response = _register(client, owner, authenticator, origin=UNLISTED_APP_ORIGIN)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, REGISTRATION_REJECTED)
        assert _logged_fields(record) == {
            "reason": PasskeyRejectionReason.UNEXPECTED_ORIGIN,
            "origin": UNLISTED_APP_ORIGIN,
        }

    def test_unexpected_rp_id_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        response = _register(client, owner, authenticator, rp_id="unexpected.example")

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, REGISTRATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNEXPECTED_RP_ID}

    def test_used_up_challenge_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        options = client.post(REGISTRATION_START, headers=owner["headers"]).json()
        credential = authenticator.register(options)
        first = client.post(
            REGISTRATION_FINISH, json={"credential": credential}, headers=owner["headers"]
        )
        assert first.status_code == 201, first.text
        assert rejections == []

        second = client.post(
            REGISTRATION_FINISH, json={"credential": credential}, headers=owner["headers"]
        )

        _assert_unchanged_rejection(second)
        record = _only_rejection(rejections, REGISTRATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNKNOWN_CHALLENGE}

    def test_passkey_that_another_account_holds_is_named(
        self,
        client: TestClient,
        session: Session,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        assert _register(client, owner, authenticator).status_code == 201
        other_account = make_account(session, "Second Owner")
        session.flush()
        other = {"account": other_account, "headers": auth(sign_in(session, other_account))}

        response = _register(client, other, authenticator)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, REGISTRATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.ALREADY_REGISTERED}

    def test_response_without_client_data_is_named_malformed(
        self, client: TestClient, owner: dict[str, Any], rejections: list[logging.LogRecord]
    ) -> None:
        client.post(REGISTRATION_START, headers=owner["headers"])

        response = client.post(
            REGISTRATION_FINISH,
            json={"credential": {"id": "incomplete"}},
            headers=owner["headers"],
        )

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, REGISTRATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.MALFORMED_RESPONSE}

    def test_unreadable_attestation_is_named_malformed(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        options = client.post(REGISTRATION_START, headers=owner["headers"]).json()
        credential = authenticator.register(options)
        credential["response"]["attestationObject"] = b64url(b"not an attestation object")

        response = client.post(
            REGISTRATION_FINISH, json={"credential": credential}, headers=owner["headers"]
        )

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, REGISTRATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.MALFORMED_RESPONSE}


class TestAuthenticationRejection:
    def test_unexpected_origin_is_named_with_the_reported_origin(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _authenticate(client, authenticator, origin=UNLISTED_APP_ORIGIN)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {
            "reason": PasskeyRejectionReason.UNEXPECTED_ORIGIN,
            "origin": UNLISTED_APP_ORIGIN,
        }

    def test_unexpected_rp_id_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _authenticate(client, authenticator, rp_id="unexpected.example")

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNEXPECTED_RP_ID}

    def test_used_up_challenge_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        options = client.post(AUTHENTICATION_START).json()
        assertion = authenticator.authenticate(options)
        first = client.post(AUTHENTICATION_FINISH, json={"credential": assertion})
        assert first.status_code == 201, first.text
        assert rejections == []

        second = client.post(AUTHENTICATION_FINISH, json={"credential": assertion})

        _assert_unchanged_rejection(second)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNKNOWN_CHALLENGE}

    def test_passkey_the_server_does_not_know_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _authenticate(client, VirtualAuthenticator())

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNKNOWN_PASSKEY}

    def test_signature_of_another_key_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _authenticate(
            client, authenticator, sign_with=ec.generate_private_key(ec.SECP256R1())
        )

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.SIGNATURE}

    def test_stalled_signature_counter_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        assert _authenticate(client, authenticator).status_code == 201

        response = _authenticate(client, authenticator, increment_counter=False)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.COUNTER}

    def test_absent_user_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _authenticate(client, authenticator, user_present=False)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.USER_NOT_PRESENT}

    def test_response_of_another_ceremony_type_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _authenticate(client, authenticator, ceremony_type="webauthn.create")

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNEXPECTED_CEREMONY_TYPE}

    def test_response_without_credential_id_is_named_malformed(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        options = client.post(AUTHENTICATION_START).json()
        assertion = authenticator.authenticate(options)
        del assertion["rawId"]

        response = client.post(AUTHENTICATION_FINISH, json={"credential": assertion})

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.MALFORMED_RESPONSE}

    def test_disabled_account_is_named_and_keeps_its_answer(
        self,
        client: TestClient,
        session: Session,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        owner["account"].disabled_at = now()
        session.flush()

        response = _authenticate(client, authenticator)

        assert response.status_code == 401
        assert response.json()["code"] == "PASSKEY_UNKNOWN"
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.ACCOUNT_INACTIVE}

    def test_successful_sign_in_logs_no_rejection(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        assert _authenticate(client, authenticator).status_code == 201
        assert rejections == []


class TestRecentAuthenticationRejection:
    def test_missing_user_verification_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _step_up(client, owner, authenticator, user_verified=False)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, STEP_UP_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.USER_NOT_VERIFIED}

    def test_used_up_challenge_is_named(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        options = client.post(STEP_UP_START, headers=owner["headers"]).json()
        assertion = authenticator.authenticate(options)
        first = client.post(
            STEP_UP_FINISH, json={"credential": assertion}, headers=owner["headers"]
        )
        assert first.status_code == 200, first.text
        assert rejections == []

        second = client.post(
            STEP_UP_FINISH, json={"credential": assertion}, headers=owner["headers"]
        )

        _assert_unchanged_rejection(second)
        record = _only_rejection(rejections, STEP_UP_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNKNOWN_CHALLENGE}

    def test_passkey_of_another_account_is_named(
        self,
        client: TestClient,
        session: Session,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        other_account = make_account(session, "Second Owner")
        session.flush()
        other = {"account": other_account, "headers": auth(sign_in(session, other_account))}
        other_authenticator = VirtualAuthenticator()
        assert _register(client, other, other_authenticator).status_code == 201

        response = _step_up(client, owner, other_authenticator)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, STEP_UP_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.FOREIGN_PASSKEY}


class TestWhatTheLineCarries:
    def test_reported_origin_is_a_bounded_field_and_not_part_of_the_message(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        oversized_origin = "https://" + "a" * 2000 + ".example"

        response = _authenticate(client, authenticator, origin=oversized_origin)

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert record.msg == AUTHENTICATION_REJECTED
        assert not record.args
        logged_origin = _logged_fields(record)["origin"]
        assert len(logged_origin) == passkeys.MAX_LOGGED_ORIGIN
        assert oversized_origin.startswith(logged_origin)

    def test_reported_origin_cannot_add_a_log_line(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)

        response = _authenticate(
            client, authenticator, origin="https://unexpected.example\nforged line\x1b[0m"
        )

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        # Read from the record itself: the log redaction that runs afterwards replaces
        # a URL it cannot parse as a whole.
        assert record.__dict__["origin"] == "https://unexpected.example_forged line_[0m"

    def test_origin_that_is_not_text_is_not_logged(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        options = client.post(AUTHENTICATION_START).json()
        assertion = authenticator.authenticate(options)
        client_data = {
            "type": "webauthn.get",
            "challenge": options["challenge"],
            "origin": {"nested": "value"},
        }
        assertion["response"]["clientDataJSON"] = b64url(json.dumps(client_data).encode("utf-8"))

        response = client.post(AUTHENTICATION_FINISH, json={"credential": assertion})

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.UNEXPECTED_ORIGIN}

    def test_line_carries_no_credential_material_or_account(
        self,
        client: TestClient,
        owner: dict[str, Any],
        authenticator: VirtualAuthenticator,
        rejections: list[logging.LogRecord],
    ) -> None:
        _register(client, owner, authenticator)
        options = client.post(AUTHENTICATION_START).json()
        assertion = authenticator.authenticate(
            options, sign_with=ec.generate_private_key(ec.SECP256R1())
        )

        response = client.post(AUTHENTICATION_FINISH, json={"credential": assertion})

        _assert_unchanged_rejection(response)
        record = _only_rejection(rejections, AUTHENTICATION_REJECTED)
        line = JsonLogFormatter().format(record)
        assert "account_id" not in json.loads(line)
        assert _logged_fields(record) == {"reason": PasskeyRejectionReason.SIGNATURE}
        for secret in (
            assertion["rawId"],
            assertion["response"]["signature"],
            assertion["response"]["authenticatorData"],
            assertion["response"]["clientDataJSON"],
            options["challenge"],
            str(owner["account"].id),
            owner["account"].id.hex,
        ):
            assert secret not in line
