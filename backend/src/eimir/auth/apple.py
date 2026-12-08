"""Sign in with Apple: where it differs from an ordinary OIDC connection.

Apple is configured as one more ``OidcConnection`` (``provider="apple"``) and
runs through the same verification path in ``eimir.auth.oidc``: discovery,
JWKS signature, issuer, audience, nonce and state. This module holds only what
Apple does differently:

- **Client secret.** Apple accepts no static secret. Every token request carries
  a short-lived ES256 JWT signed with the private key the operator created in
  the Apple Developer account (Team ID, key ID, key file).
- **Form-post return.** Apple returns the code as a form POST when name or
  e-mail is requested, and sends the person's name only there, only on the
  first authorization. An API endpoint receives the POST, keeps the name with
  the started request and forwards the browser to the web return page.
- **``email_verified``** may arrive as the string ``"true"``.
- **Native iOS.** The Apple sheet in the iOS app obtains the code for the
  app's bundle ID; it is exchanged without redirect address or PKCE.
- **Revocation.** The refresh token is kept, encrypted, only so eimir. can
  revoke the authorization when the person unlinks Apple or deletes the
  Account (App Store Review Guideline 5.1.1(v)).
"""

from __future__ import annotations

import json
import logging
import re
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlencode
from uuid import UUID

import httpx
import jwt
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from eimir.auth.tokens import hash_token
from eimir.config import APPLE_ISSUER, OidcConnection, get_settings
from eimir.core.clock import now
from eimir.core.errors import ValidationError
from eimir.identity.models import (
    AuthIdentity,
    OidcAuthRequest,
    OidcProviderGrant,
    OidcProviderGrantPayload,
)

log = logging.getLogger(__name__)

CLIENT_SECRET_LIFETIME = timedelta(minutes=5)
"""Apple allows up to six months; a secret per request needs only minutes."""

REVOCATION_ENDPOINT = f"{APPLE_ISSUER}/auth/revoke"
REVOCATION_BATCH = 50
MAX_REVOCATION_ATTEMPTS = 40
"""About ten days at the six-hour maintenance interval, then the row is dropped."""

MAX_DISPLAY_NAME = 200
HTTP_TIMEOUT = 10.0

PROVIDER_UNAVAILABLE = "OIDC_PROVIDER_UNREACHABLE"


def is_apple(configured: OidcConnection) -> bool:
    return configured.provider == "apple"


def client() -> httpx.Client:
    """Outbound client for revocation; tests substitute the transport."""
    return httpx.Client(timeout=HTTP_TIMEOUT, follow_redirects=False)


def client_secret(configured: OidcConnection, client_id: str) -> str:
    """Sign the client secret for one token or revocation request.

    ``client_id`` is the Services ID for the web flow or the bundle ID for a
    code the iOS app obtained; Apple checks it against the ``sub`` claim.
    """
    try:
        key = Path(configured.apple_private_key_file or "").read_text(encoding="ascii")
        issued_at = now()
        return jwt.encode(
            {
                "iss": configured.apple_team_id,
                "iat": int(issued_at.timestamp()),
                "exp": int((issued_at + CLIENT_SECRET_LIFETIME).timestamp()),
                "aud": APPLE_ISSUER,
                "sub": client_id,
            },
            key,
            algorithm="ES256",
            headers={"kid": configured.apple_key_id},
        )
    except (OSError, ValueError, jwt.PyJWTError) as error:
        # The message never includes the path or key material.
        log.error("apple client secret unavailable", extra={"connection": configured.id})
        raise ValidationError(
            "The sign-in provider is currently unavailable.", PROVIDER_UNAVAILABLE
        ) from error


def email_is_verified(claims: dict[str, Any]) -> bool:
    """Apple sends ``email_verified`` as a boolean or as the string ``"true"``."""
    value = claims.get("email_verified")
    return value is True or value == "true"


def _bounded_name(*parts: object) -> str | None:
    words = [part.strip() for part in parts if isinstance(part, str) and part.strip()]
    name = " ".join(words)[:MAX_DISPLAY_NAME].strip()
    return name or None


def name_from_form_user(raw: str | None) -> str | None:
    """Read the name from the ``user`` field of Apple's first form-post return.

    The field is a JSON object ``{"name": {"firstName", "lastName"}, "email"}``.
    It is not signed, so it is used only as the display name of the Account
    that the signed ID token of the same request creates, never as identity.
    """
    if not raw or len(raw) > 4096:
        return None
    try:
        user = json.loads(raw)
    except ValueError:
        return None
    name = user.get("name") if isinstance(user, dict) else None
    if not isinstance(name, dict):
        return None
    return _bounded_name(name.get("firstName"), name.get("lastName"))


def name_from_native(raw: str | None) -> str | None:
    """Bound the name the iOS sheet returned on the first authorization."""
    return _bounded_name(raw)


def remember_returned_name(session: Session, connection_id: str, state: str, name: str) -> None:
    """Keep the name with the started request until the callback creates the Account.

    Only an open request of this connection takes the name, and only once.
    """
    request = session.execute(
        select(OidcAuthRequest)
        .where(OidcAuthRequest.state_hash == hash_token(state))
        .with_for_update()
    ).scalar_one_or_none()
    if (
        request is None
        or request.connection_id != connection_id
        or request.consumed_at is not None
        or request.expires_at <= now()
        or request.provider_display_name is not None
    ):
        return
    request.provider_display_name = name
    session.flush()


MAX_FORM_POST_BYTES = 16384
_RETURN_VALUE = re.compile(r"[A-Za-z0-9._~-]{1,2048}")
_ERROR_VALUE = re.compile(r"[a-z_]{1,64}")


def _single(fields: dict[str, list[str]], name: str) -> str | None:
    values = fields.get(name) or []
    return values[0] if len(values) == 1 else None


def form_post_return(session: Session, connection_id: str, fields: dict[str, list[str]]) -> str:
    """Handle Apple's form-post return; answer the address to forward the browser to.

    Only values of a safe shape are forwarded: ``code``, ``state`` and an
    ``error`` code. The return page completes the flow exactly as for any other
    provider, so this step never signs anyone in. An unknown connection or an
    unusable post still forwards to the return page, which then reports that
    the attempt is no longer valid.
    """
    configured = get_settings().oidc_connection(connection_id)
    if configured is None or not is_apple(configured) or configured.apple_return_uri is None:
        raise ValidationError("This sign-in method is not available.", "OIDC_CONNECTION_UNKNOWN")
    forwarded: dict[str, str] = {}
    state = _single(fields, "state")
    if state is not None and _RETURN_VALUE.fullmatch(state):
        forwarded["state"] = state
    code = _single(fields, "code")
    if code is not None and _RETURN_VALUE.fullmatch(code):
        forwarded["code"] = code
    error = _single(fields, "error")
    if error is not None:
        forwarded["error"] = error if _ERROR_VALUE.fullmatch(error) else "invalid_request"
    elif "code" not in forwarded:
        forwarded["error"] = "invalid_request"

    name = name_from_form_user(_single(fields, "user"))
    if name is not None and "state" in forwarded and "code" in forwarded:
        remember_returned_name(session, configured.id, forwarded["state"], name)

    separator = "&" if "?" in configured.apple_return_uri else "?"
    return f"{configured.apple_return_uri}{separator}{urlencode(forwarded)}"


def keep_grant(
    session: Session,
    configured: OidcConnection,
    *,
    identity: AuthIdentity,
    client_id: str,
    refresh_token: str,
) -> None:
    """Keep the newest refresh token of an identity, replacing an older one.

    The older token is not revoked: revoking any token ends the whole
    authorization at Apple, which would undo the sign-in that just happened.
    """
    if not refresh_token or len(refresh_token) > 4096:
        return
    session.execute(delete(OidcProviderGrant).where(OidcProviderGrant.identity_id == identity.id))
    session.add(
        OidcProviderGrant(
            identity_id=identity.id,
            connection_id=configured.id,
            client_id=client_id,
            payload=OidcProviderGrantPayload(refresh_token=refresh_token),
        )
    )
    session.flush()


def discard_grant(session: Session, identity_id: UUID) -> None:
    """Forget the token without revoking it, when Apple already ended consent."""
    session.execute(delete(OidcProviderGrant).where(OidcProviderGrant.identity_id == identity_id))


def _revoke(configured: OidcConnection, grant: OidcProviderGrant) -> bool:
    """Revoke one token; ``True`` when it is gone at Apple (or never valid)."""
    data = {
        "client_id": grant.client_id,
        "client_secret": client_secret(configured, grant.client_id),
        "token": grant.payload.refresh_token,
        "token_type_hint": "refresh_token",
    }
    try:
        with client() as http:
            response = http.post(REVOCATION_ENDPOINT, data=data)
    except httpx.HTTPError:
        return False
    if response.status_code == 200:
        return True
    # ``invalid_grant``: the token is already revoked or expired, so the
    # authorization it stood for no longer exists.
    try:
        error = response.json().get("error")
    except ValueError:
        error = None
    return response.status_code == 400 and error == "invalid_grant"


def revoke_pending(session: Session) -> int:
    """Revoke tokens whose identity was unlinked or deleted; return how many."""
    pending = (
        session.execute(
            select(OidcProviderGrant)
            .where(OidcProviderGrant.identity_id.is_(None))
            .order_by(OidcProviderGrant.created_at)
            .limit(REVOCATION_BATCH)
            .with_for_update(skip_locked=True)
        )
        .scalars()
        .all()
    )
    settings = get_settings()
    revoked = 0
    for grant in pending:
        configured = settings.oidc_connection(grant.connection_id)
        done = False
        if configured is not None and is_apple(configured):
            try:
                done = _revoke(configured, grant)
            except ValidationError:
                done = False
        if done:
            session.delete(grant)
            revoked += 1
            continue
        grant.revocation_attempts += 1
        if grant.revocation_attempts >= MAX_REVOCATION_ATTEMPTS:
            log.warning(
                "apple token revocation abandoned", extra={"connection": grant.connection_id}
            )
            session.delete(grant)
    session.flush()
    return revoked


__all__ = [
    "CLIENT_SECRET_LIFETIME",
    "client_secret",
    "discard_grant",
    "email_is_verified",
    "form_post_return",
    "is_apple",
    "keep_grant",
    "name_from_form_user",
    "name_from_native",
    "remember_returned_name",
    "revoke_pending",
]
