"""Emailed one-time codes as a recent-authentication method (App Store 5.1.1(v)).

An Account that signs in only with an email link or a passkey must be able to
confirm Account deletion in every client, including the iOS app.
"""

from __future__ import annotations

import re
from datetime import timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from eimir.auth import recent_auth, recent_email_codes, sessions
from eimir.auth.recent_auth_models import (
    RecentAuthenticationEmailCode,
    RecentAuthenticationGrant,
)
from eimir.core.clock import now
from eimir.identity.models import Account, AccountEmail, DeviceSession
from eimir.mail import MailMessage, MailSender, sender
from tests.conftest import auth, requires_database

pytestmark = [pytest.mark.integration, requires_database]

CAPABILITIES = "/api/v1/auth/recent-authentication/account-deletion"
SEND = "/api/v1/auth/recent-authentication/account-deletion/email-code"
VERIFY = "/api/v1/auth/recent-authentication/account-deletion/email-code/verify"
ADDRESS = "email-only@example.org"


class Mailbox(MailSender):
    def __init__(self) -> None:
        self.messages: list[MailMessage] = []

    def send(self, message: MailMessage) -> None:
        self.messages.append(message)

    def last_code(self) -> str:
        match = re.search(r"^(\d{6})$", self.messages[-1].body, re.MULTILINE)
        assert match is not None, self.messages[-1].body
        return match.group(1)


@pytest.fixture
def mailbox(client):  # type: ignore[no-untyped-def]
    box = Mailbox()
    client.app.dependency_overrides[sender] = lambda: box
    return box


def _account(session: Session, *, verified: bool = True) -> Account:
    account = Account(display_name="Email Only")
    session.add(account)
    session.flush()
    session.add(
        AccountEmail(
            account_id=account.id,
            email=ADDRESS,
            is_primary=True,
            verified_at=now() if verified else None,
        )
    )
    session.flush()
    return account


def _headers(session: Session, account: Account) -> dict[str, str]:
    _, tokens = sessions.start_session(session, account)
    session.flush()
    return auth(tokens.access_token)


def _grants(session: Session) -> int:
    return session.execute(select(func.count()).select_from(RecentAuthenticationGrant)).scalar_one()


def test_capabilities_offer_the_code_to_a_verified_address_in_every_client(
    client, session: Session
) -> None:  # type: ignore[no-untyped-def]
    headers = _headers(session, _account(session))
    for query in ("", "?client=android", "?client=ios"):
        response = client.get(f"{CAPABILITIES}{query}", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["emailCode"] is True
        assert response.json()["localPassword"] is False


def test_an_unverified_address_gets_no_code(client, session: Session, mailbox: Mailbox) -> None:  # type: ignore[no-untyped-def]
    headers = _headers(session, _account(session, verified=False))
    assert client.get(CAPABILITIES, headers=headers).json()["emailCode"] is False

    response = client.post(SEND, headers=headers)
    assert response.status_code == 403
    assert response.json()["code"] == recent_auth.RecentAuthenticationErrorCode.METHOD_UNAVAILABLE
    assert mailbox.messages == []


def test_the_mailed_code_confirms_once_and_only_for_this_session(
    client, session: Session, mailbox: Mailbox
) -> None:  # type: ignore[no-untyped-def]
    account = _account(session)
    headers = _headers(session, account)
    other_session = _headers(session, account)

    sent = client.post(SEND, headers=headers)
    assert sent.status_code == 204, sent.text
    message = mailbox.messages[-1]
    assert message.to == ADDRESS
    code = mailbox.last_code()
    assert code in message.html
    # The person types the code in; the mail carries no sign-in or action link.
    assert "#token=" not in message.body
    assert "/auth/" not in message.body
    stored = session.execute(select(RecentAuthenticationEmailCode)).scalar_one()
    assert code not in stored.code_hash

    # Another session of the same Account cannot use it.
    elsewhere = client.post(VERIFY, headers=other_session, json={"code": code})
    assert elsewhere.status_code == 422
    assert (
        elsewhere.json()["code"]
        == recent_email_codes.RecentAuthenticationEmailCodeErrorCode.INVALID
    )

    wrong = "000000" if code != "000000" else "111111"
    rejected = client.post(VERIFY, headers=headers, json={"code": wrong})
    assert rejected.status_code == 422
    assert _grants(session) == 0

    accepted = client.post(VERIFY, headers=headers, json={"code": f" {code} "})
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["method"] == "EMAIL_CODE"
    assert accepted.json()["purpose"] == "ACCOUNT_DELETION"
    assert _grants(session) == 1

    replay = client.post(VERIFY, headers=headers, json={"code": code})
    assert replay.status_code == 422


def test_a_new_code_replaces_the_open_one(client, session: Session, mailbox: Mailbox) -> None:  # type: ignore[no-untyped-def]
    headers = _headers(session, _account(session))
    assert client.post(SEND, headers=headers).status_code == 204
    first = mailbox.last_code()
    assert client.post(SEND, headers=headers).status_code == 204
    second = mailbox.last_code()

    if first != second:
        assert client.post(VERIFY, headers=headers, json={"code": first}).status_code == 422
    assert client.post(VERIFY, headers=headers, json={"code": second}).status_code == 200


def test_an_expired_code_is_refused(client, session: Session, mailbox: Mailbox) -> None:  # type: ignore[no-untyped-def]
    headers = _headers(session, _account(session))
    assert client.post(SEND, headers=headers).status_code == 204
    code = mailbox.last_code()
    row = session.execute(select(RecentAuthenticationEmailCode)).scalar_one()
    row.expires_at = now() - timedelta(seconds=1)
    session.flush()

    assert client.post(VERIFY, headers=headers, json={"code": code}).status_code == 422
    assert _grants(session) == 0


def test_guessing_is_limited_per_session(client, session: Session, mailbox: Mailbox) -> None:  # type: ignore[no-untyped-def]
    headers = _headers(session, _account(session))
    assert client.post(SEND, headers=headers).status_code == 204
    code = mailbox.last_code()
    wrong = "000000" if code != "000000" else "111111"

    for _ in range(recent_email_codes.VERIFY_LIMIT.attempts):
        assert client.post(VERIFY, headers=headers, json={"code": wrong}).status_code == 422
    limited = client.post(VERIFY, headers=headers, json={"code": code})
    assert limited.status_code == 429
    assert _grants(session) == 0


def test_sending_is_limited_per_account(client, session: Session, mailbox: Mailbox) -> None:  # type: ignore[no-untyped-def]
    headers = _headers(session, _account(session))
    for _ in range(recent_email_codes.SEND_LIMIT.attempts):
        assert client.post(SEND, headers=headers).status_code == 204
    assert client.post(SEND, headers=headers).status_code == 429
    assert len(mailbox.messages) == recent_email_codes.SEND_LIMIT.attempts


def test_the_grant_unlocks_account_deletion(client, session: Session, mailbox: Mailbox) -> None:  # type: ignore[no-untyped-def]
    account = _account(session)
    headers = _headers(session, account)
    assert client.post(SEND, headers=headers).status_code == 204
    assert (
        client.post(VERIFY, headers=headers, json={"code": mailbox.last_code()}).status_code == 200
    )
    device_session = session.execute(
        select(DeviceSession).where(DeviceSession.account_id == account.id)
    ).scalar_one()
    grant = recent_auth.require_grant(
        session,
        account,
        device_session,
        purpose=recent_auth.RecentAuthenticationPurpose.ACCOUNT_DELETION,
    )
    assert grant.method == "EMAIL_CODE"


def test_prune_removes_consumed_and_expired_codes(
    client, session: Session, mailbox: Mailbox
) -> None:  # type: ignore[no-untyped-def]
    headers = _headers(session, _account(session))
    assert client.post(SEND, headers=headers).status_code == 204
    assert (
        client.post(VERIFY, headers=headers, json={"code": mailbox.last_code()}).status_code == 200
    )
    assert recent_email_codes.prune_codes(session) == 1
    assert session.execute(select(RecentAuthenticationEmailCode)).first() is None
