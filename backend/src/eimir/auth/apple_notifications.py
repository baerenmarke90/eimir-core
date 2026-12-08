"""Server-to-server notifications of Sign in with Apple.

Apple posts a signed JWT when a person stops using Sign in with Apple for the
app (``consent-revoked``), deletes their Apple Account (``account-delete``), or
turns e-mail forwarding through the private relay off or on
(``email-disabled`` / ``email-enabled``).

The token is verified exactly like an ID token, against Apple's JWKS, issuer
and this connection's client IDs. Consent and account events remove the linked
identity: Apple will not confirm that identity again, so keeping it would only
be a dead sign-in method. The provider token is forgotten without revocation
because Apple has already ended the authorization. Relay events are logged
without the address and change nothing; mail to a relay address that is turned
off simply is not delivered, like mail to any address that stopped working.
"""

from __future__ import annotations

import json
import logging
from typing import Any

import jwt
from sqlalchemy.orm import Session

from eimir.auth import apple, oidc
from eimir.config import OidcConnection
from eimir.core.errors import ValidationError
from eimir.db.locks import lock_subject
from eimir.identity import service as accounts

log = logging.getLogger(__name__)

IDENTITY_ENDING_EVENTS = frozenset({"consent-revoked", "account-delete"})
KNOWN_EVENTS = IDENTITY_ENDING_EVENTS | {"email-disabled", "email-enabled"}

INVALID_NOTIFICATION = "OIDC_NOTIFICATION_INVALID"


def _invalid() -> ValidationError:
    return ValidationError("This notification is not valid.", INVALID_NOTIFICATION)


def _verified_event(
    configured: OidcConnection, discovery: oidc.Discovery, token: str
) -> dict[str, Any]:
    audiences = [configured.client_id]
    if configured.ios_client_id is not None:
        audiences.append(configured.ios_client_id)
    key_set = jwt.PyJWKSet.from_dict(oidc._get_json(discovery.jwks_uri, kind="jwks"))
    try:
        header = jwt.get_unverified_header(token)
        key = oidc._matching_key(key_set, header.get("kid"))
        claims: dict[str, Any] = jwt.decode(
            token,
            key=key.key,
            algorithms=list(oidc.ALLOWED_ALGORITHMS),
            audience=audiences,
            issuer=discovery.issuer,
            options={"require": ["iat", "iss", "aud"]},
        )
    except (jwt.PyJWTError, KeyError, ValueError) as error:
        log.info("apple notification rejected", extra={"connection": configured.id})
        raise _invalid() from error

    events = claims.get("events")
    if isinstance(events, str):
        try:
            events = json.loads(events)
        except ValueError as error:
            raise _invalid() from error
    if not isinstance(events, dict):
        raise _invalid()
    return events


def handle(session: Session, connection_id: str, token: str) -> None:
    """Verify one notification and apply it; repeated delivery is harmless."""
    configured = oidc.connection(connection_id)
    if not apple.is_apple(configured):
        raise ValidationError(
            "This sign-in method is not available.", oidc.OidcErrorCode.UNKNOWN_CONNECTION
        )
    discovery = oidc.discover(configured)
    event = _verified_event(configured, discovery, token)

    kind = event.get("type")
    subject = event.get("sub")
    if kind not in KNOWN_EVENTS or not isinstance(subject, str) or not subject.strip():
        log.info("apple notification ignored", extra={"connection": configured.id})
        return
    log.info("apple notification received", extra={"connection": configured.id, "event": kind})
    if kind not in IDENTITY_ENDING_EVENTS:
        return

    lock_subject(session, oidc.IDENTITY_LOCK, discovery.issuer, subject)
    identity = accounts.oidc_identity(session, issuer=discovery.issuer, subject=subject)
    if identity is None or identity.connection_id != configured.id:
        return
    apple.discard_grant(session, identity.id)
    session.delete(identity)
    session.flush()


__all__ = ["handle"]
