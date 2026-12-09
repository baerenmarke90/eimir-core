"""One-time email codes for session-bound recent authentication.

Accounts that sign in only with an email link or a passkey need a way to
confirm a high-risk action in every client. The iOS app cannot rely on a
passkey and such an Account has no password or provider. A short code sent to
the Account's verified primary address closes that gap.

The code proves control of the mailbox, which on this deployment already grants
sign-in through the email link, so it adds no weaker path into the Account. It
is offered only where email-link sign-in is enabled.

Each code is bound to one Account, one DeviceSession and one purpose. Requesting
a new code replaces the open one. Wrong guesses count against a per-session
limit that survives the failing request's rollback. Only a hash of the code is
stored, and the row is consumed by the first correct entry.
"""

from __future__ import annotations

import hmac
import secrets
from datetime import timedelta

from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from eimir.auth import rate_limit, recent_auth
from eimir.auth.auth_links import deliver
from eimir.auth.recent_auth_models import RecentAuthenticationEmailCode
from eimir.auth.tokens import hash_token
from eimir.core.clock import now
from eimir.core.errors import ForbiddenError, ValidationError
from eimir.i18n import account_locale
from eimir.identity.models import Account, AccountEmail, DeviceSession
from eimir.mail import MailSender
from eimir.mail.auth_mail import reauthentication_code_mail

CODE_LIFETIME = timedelta(minutes=10)
CODE_DIGITS = 6

ACTION_SEND = "recent_auth_email_code_send"
ACTION_VERIFY = "recent_auth_email_code_verify"
SEND_LIMIT = rate_limit.MAGIC_LINK
VERIFY_LIMIT = rate_limit.Limit(attempts=5, window=timedelta(minutes=15))


class RecentAuthenticationEmailCodeErrorCode:
    INVALID = "RECENT_AUTHENTICATION_CODE_INVALID"


def _unavailable() -> ForbiddenError:
    return ForbiddenError(
        "Email code recent authentication is not available for this Account.",
        recent_auth.RecentAuthenticationErrorCode.METHOD_UNAVAILABLE,
    )


def verified_primary_email(session: Session, account: Account) -> AccountEmail | None:
    """The address a code may be sent to: the Account's verified primary email."""
    return session.execute(
        select(AccountEmail).where(
            AccountEmail.account_id == account.id,
            AccountEmail.is_primary.is_(True),
            AccountEmail.verified_at.is_not(None),
        )
    ).scalar_one_or_none()


def _code_hash(row_id: str, code: str) -> str:
    # The row id separates equal codes of different requests in the table.
    return hash_token(f"{row_id}:{code}")


def _context_key(account: Account, device_session: DeviceSession) -> str:
    return f"{account.id}:{device_session.id}"


def send(
    session: Session,
    account: Account,
    device_session: DeviceSession,
    *,
    purpose: recent_auth.RecentAuthenticationPurpose,
    mail: MailSender,
) -> None:
    """Send a new code to the verified primary address; older open codes end."""
    recent_auth.ensure_context(account, device_session)
    email = verified_primary_email(session, account)
    if email is None:
        raise _unavailable()

    rate_limit.check(session, ACTION_SEND, str(account.id), SEND_LIMIT)
    rate_limit.record_attempt(session, ACTION_SEND, str(account.id))

    session.execute(
        delete(RecentAuthenticationEmailCode).where(
            RecentAuthenticationEmailCode.account_id == account.id,
            RecentAuthenticationEmailCode.device_session_id == device_session.id,
            RecentAuthenticationEmailCode.purpose == purpose.value,
        )
    )
    code = f"{secrets.randbelow(10**CODE_DIGITS):0{CODE_DIGITS}d}"
    current_time = now()
    row = RecentAuthenticationEmailCode(
        account_id=account.id,
        device_session_id=device_session.id,
        purpose=purpose.value,
        code_hash="",
        expires_at=current_time + CODE_LIFETIME,
        created_at=current_time,
    )
    session.add(row)
    session.flush()
    row.code_hash = _code_hash(str(row.id), code)
    session.flush()

    deliver(
        mail,
        reauthentication_code_mail(
            to=email.email,
            locale=account_locale(account),
            code=code,
            lifetime=CODE_LIFETIME,
        ),
    )


def verify(
    session: Session,
    account: Account,
    device_session: DeviceSession,
    *,
    purpose: recent_auth.RecentAuthenticationPurpose,
    code: str,
) -> recent_auth.RecentAuthenticationResult:
    """Consume a correct, live code and issue the session-bound grant."""
    recent_auth.ensure_context(account, device_session)
    key = _context_key(account, device_session)
    rate_limit.check(session, ACTION_VERIFY, key, VERIFY_LIMIT)

    current_time = now()
    row = session.execute(
        select(RecentAuthenticationEmailCode)
        .where(
            RecentAuthenticationEmailCode.account_id == account.id,
            RecentAuthenticationEmailCode.device_session_id == device_session.id,
            RecentAuthenticationEmailCode.purpose == purpose.value,
            RecentAuthenticationEmailCode.consumed_at.is_(None),
            RecentAuthenticationEmailCode.expires_at > current_time,
        )
        .with_for_update()
    ).scalar_one_or_none()

    candidate = code.strip()
    if (
        row is None
        or len(candidate) != CODE_DIGITS
        or not candidate.isdigit()
        or not hmac.compare_digest(row.code_hash, _code_hash(str(row.id), candidate))
    ):
        rate_limit.preserve_attempt_after_rollback(session, ACTION_VERIFY, key)
        # 422, not 401: a wrong code says nothing about the session itself.
        raise ValidationError(
            "The confirmation code is wrong or no longer valid.",
            RecentAuthenticationEmailCodeErrorCode.INVALID,
        )

    row.consumed_at = current_time
    rate_limit.clear(session, ACTION_VERIFY, key)
    return recent_auth.issue_grant(
        session,
        account,
        device_session,
        purpose=purpose,
        method=recent_auth.RecentAuthenticationMethod.EMAIL_CODE,
    )


def prune_codes(session: Session) -> int:
    """Remove expired and consumed codes; verification never depends on this pass."""
    result = session.execute(
        delete(RecentAuthenticationEmailCode).where(
            or_(
                RecentAuthenticationEmailCode.expires_at <= now(),
                RecentAuthenticationEmailCode.consumed_at.is_not(None),
            )
        )
    )
    return int(getattr(result, "rowcount", 0) or 0)
