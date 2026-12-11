"""Reason codes for the library failures no virtual-authenticator journey produces (#78).

The integration suite drives origin, RP ID, challenge, signature, counter, user
presence, and user verification through the real library. The cases here need
an attested or deliberately broken authenticator, so they name the library's
failure directly.
"""

from __future__ import annotations

import pytest
from webauthn.helpers.exceptions import (
    InvalidAuthenticationResponse,
    InvalidRegistrationResponse,
)

from eimir.auth import passkeys
from eimir.auth.passkeys import PasskeyRejectionReason
from tests.support.authenticator import b64url


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (
            InvalidRegistrationResponse(
                "User presence was required, but was not present during attestation"
            ),
            PasskeyRejectionReason.USER_NOT_PRESENT,
        ),
        (
            InvalidRegistrationResponse(
                "User verification is required but user was not verified during attestation"
            ),
            PasskeyRejectionReason.USER_NOT_VERIFIED,
        ),
        (
            InvalidRegistrationResponse("Authenticator did not provide attested credential data"),
            PasskeyRejectionReason.ATTESTATION,
        ),
        (
            InvalidRegistrationResponse('Unsupported attestation type "unknown"'),
            PasskeyRejectionReason.ATTESTATION,
        ),
        (
            InvalidRegistrationResponse("Attestation statement could not be verified"),
            PasskeyRejectionReason.ATTESTATION,
        ),
        (
            InvalidAuthenticationResponse("id and raw_id were not equivalent"),
            PasskeyRejectionReason.MALFORMED_RESPONSE,
        ),
        (ValueError("Incorrect padding"), PasskeyRejectionReason.MALFORMED_RESPONSE),
        (KeyError("response"), PasskeyRejectionReason.MALFORMED_RESPONSE),
    ],
    ids=[
        "registration-user-absent",
        "registration-user-not-verified",
        "attested-data-missing",
        "attestation-format-unsupported",
        "attestation-not-verified",
        "identifiers-differ",
        "undecodable-value",
        "missing-member",
    ],
)
def test_library_failure_maps_to_its_reason(error: Exception, reason: str) -> None:
    assert passkeys._library_reason(error) == reason


def test_library_message_without_a_mapping_stays_a_reason_and_never_raises() -> None:
    error = InvalidAuthenticationResponse("A message a later library version introduces")

    assert passkeys._library_reason(error) == PasskeyRejectionReason.UNCLASSIFIED


@pytest.mark.parametrize(
    "credential",
    [
        {},
        {"response": "not an object"},
        {"response": {"clientDataJSON": 7}},
        {"response": {"clientDataJSON": b64url(b"not json")}},
        {"response": {"clientDataJSON": b64url(b'["a list"]')}},
        {"response": {"clientDataJSON": b64url(b'{"challenge":"only"}')}},
    ],
    ids=[
        "no-response",
        "response-not-an-object",
        "client-data-not-text",
        "client-data-not-json",
        "client-data-not-an-object",
        "no-origin",
    ],
)
def test_unreadable_client_data_reports_no_origin(credential: dict[str, object]) -> None:
    assert passkeys._reported_origin(credential) is None
