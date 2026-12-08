"""Sign in with Apple as an OIDC connection, against a mocked Apple (no Apple account exists).

Covers what differs from an ordinary provider: the signed ES256 client secret,
the form-post return with the once-only name, ``email_verified`` as a string,
the native iOS sheet (bundle-ID audience, no redirect address or PKCE),
refresh-token revocation on unlink and account deletion, and Apple's
server-to-server notifications.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from pydantic import ValidationError as SettingsValidationError
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from eimir import config
from eimir.auth import apple, oidc, recent_auth
from eimir.auth.recent_auth_models import RecentAuthenticationOidcRequest
from eimir.auth.tokens import hash_token
from eimir.config import APPLE_ISSUER, Deployment, MailTransport, OidcConnection, Settings
from eimir.identity.models import (
    Account,
    AccountEmail,
    AuthIdentity,
    AuthProvider,
    OidcAuthRequest,
    OidcProviderGrant,
)
from eimir.legal.terms import TERMS_OF_USE_VERSION
from tests.conftest import auth, make_account, requires_database, sign_in

pytestmark = [pytest.mark.integration, requires_database]

CONNECTION = "apple"
SERVICES_ID = "de.eimir.app.signin"
BUNDLE_ID = "de.eimir.app"
TEAM_ID = "TEAMID1234"
KEY_ID = "KEYID12345"
API_RETURN = "https://app.example/api/v1/auth/oidc/apple/return"
WEB_RETURN = "https://app.example/auth/oidc/apple"
START = f"/api/v1/auth/oidc/{CONNECTION}/start"
LINK = f"/api/v1/auth/oidc/{CONNECTION}/link"
RETURN = f"/api/v1/auth/oidc/{CONNECTION}/return"
CALLBACK = f"/api/v1/auth/oidc/{CONNECTION}/callback"
NOTIFICATIONS = f"/api/v1/auth/oidc/{CONNECTION}/notifications"
RECENT_START = f"/api/v1/auth/recent-authentication/account-deletion/oidc/{CONNECTION}/start"
RECENT_CALLBACK = f"/api/v1/auth/recent-authentication/account-deletion/oidc/{CONNECTION}/callback"
SIGNUP = {"signup": True, "acceptedTermsVersion": TERMS_OF_USE_VERSION}
RELAY = "x7k2m9@privaterelay.appleid.com"


@pytest.fixture(scope="module")
def id_token_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture(scope="module")
def client_key() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


@pytest.fixture
def key_file(tmp_path: Path, client_key: ec.EllipticCurvePrivateKey) -> Path:
    path = tmp_path / "AuthKey.p8"
    path.write_bytes(
        client_key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    return path


class FakeApple:
    """Apple's discovery, JWKS, token and revocation endpoints."""

    def __init__(self, key: rsa.RSAPrivateKey) -> None:
        public = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
        public.update({"kid": "apple-key", "use": "sig", "alg": "RS256"})
        self.key = key
        self.jwks = {"keys": [public]}
        self.id_token = ""
        self.refresh_token: str | None = "apple-refresh-token"
        self.token_requests: list[dict[str, str]] = []
        self.revocations: list[dict[str, str]] = []
        self.revocation_status = 200
        self.revocation_error = ""

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/.well-known/openid-configuration"):
            return httpx.Response(
                200,
                json={
                    "issuer": APPLE_ISSUER,
                    "authorization_endpoint": f"{APPLE_ISSUER}/auth/authorize",
                    "token_endpoint": f"{APPLE_ISSUER}/auth/token",
                    "jwks_uri": f"{APPLE_ISSUER}/auth/keys",
                },
            )
        if path == "/auth/keys":
            return httpx.Response(200, json=self.jwks)
        form = {key: values[0] for key, values in parse_qs(request.content.decode()).items()}
        if path == "/auth/token":
            self.token_requests.append(form)
            body: dict[str, Any] = {"token_type": "Bearer", "id_token": self.id_token}
            if self.refresh_token is not None:
                body["refresh_token"] = self.refresh_token
            return httpx.Response(200, json=body)
        if path == "/auth/revoke":
            self.revocations.append(form)
            if self.revocation_error:
                return httpx.Response(self.revocation_status, json={"error": self.revocation_error})
            return httpx.Response(self.revocation_status)
        return httpx.Response(404)

    def sign(self, claims: dict[str, Any]) -> str:
        current = datetime.now(UTC)
        payload = {
            "iss": APPLE_ISSUER,
            "aud": SERVICES_ID,
            "iat": int(current.timestamp()),
            "exp": int((current + timedelta(minutes=5)).timestamp()),
            **claims,
        }
        return jwt.encode(payload, self.key, algorithm="RS256", headers={"kid": "apple-key"})


def apple_connection(key_file: Path, **changes: Any) -> OidcConnection:
    values: dict[str, Any] = {
        "id": CONNECTION,
        "provider": "apple",
        "issuer": APPLE_ISSUER,
        "client_id": SERVICES_ID,
        "redirect_uri": API_RETURN,
        "android_redirect_uri": API_RETURN,
        "apple_team_id": TEAM_ID,
        "apple_key_id": KEY_ID,
        "apple_private_key_file": str(key_file),
        "apple_return_uri": WEB_RETURN,
        "ios_client_id": BUNDLE_ID,
    }
    values.update(changes)
    return OidcConnection(**values)


@pytest.fixture
def fake_apple(
    id_token_key: rsa.RSAPrivateKey, key_file: Path, monkeypatch: pytest.MonkeyPatch
) -> FakeApple:
    fake = FakeApple(id_token_key)
    settings = Settings(
        environment="test",  # type: ignore[arg-type]
        deployment=Deployment.CLOUD,
        mail_transport=MailTransport.SMTP,
        oidc_connections=[apple_connection(key_file)],
    )

    def transport() -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(fake.handler))

    for target in (oidc, apple):
        monkeypatch.setattr(target, "client", transport)
        monkeypatch.setattr(target, "get_settings", lambda: settings)
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    monkeypatch.setattr(recent_auth, "get_settings", lambda: settings)
    return fake


def auth_request(session: Session, state: str) -> OidcAuthRequest:
    return session.execute(
        select(OidcAuthRequest).where(OidcAuthRequest.state_hash == hash_token(state))
    ).scalar_one()


def started(client, body: dict[str, Any]) -> dict[str, Any]:  # type: ignore[no-untyped-def]
    response = client.post(START, json=body)
    assert response.status_code == 201, response.text
    return response.json()


def grants(session: Session) -> list[OidcProviderGrant]:
    return list(session.execute(select(OidcProviderGrant)).scalars())


class TestConfiguration:
    def test_apple_needs_its_key_settings(self, key_file: Path) -> None:
        with pytest.raises(SettingsValidationError, match="apple_team_id"):
            apple_connection(key_file, apple_key_id=None)

    def test_apple_never_takes_a_static_secret(self, key_file: Path) -> None:
        with pytest.raises(SettingsValidationError, match="signs its client secret"):
            apple_connection(key_file, client_secret="static")

    def test_apple_requires_apples_issuer(self, key_file: Path) -> None:
        with pytest.raises(SettingsValidationError, match="issuer"):
            apple_connection(key_file, issuer="https://apple.example")

    def test_identifiers_and_key_path_are_checked(self, key_file: Path) -> None:
        with pytest.raises(SettingsValidationError, match="Apple identifiers"):
            apple_connection(key_file, apple_team_id="team")
        with pytest.raises(SettingsValidationError, match="absolute file path"):
            apple_connection(key_file, apple_private_key_file="AuthKey.p8")

    def test_default_scopes_become_apples(self, key_file: Path) -> None:
        assert apple_connection(key_file).scopes == "name email"

    def test_other_providers_refuse_apple_settings(self) -> None:
        with pytest.raises(SettingsValidationError, match="provider apple"):
            OidcConnection(
                id="google",
                provider="google",
                issuer="https://accounts.google.com",
                client_id="id",
                redirect_uri="https://app.example/auth/oidc/google",
                ios_client_id=BUNDLE_ID,
            )


class TestClientSecret:
    def test_is_a_short_lived_es256_jwt_for_the_given_client(
        self, key_file: Path, client_key: ec.EllipticCurvePrivateKey
    ) -> None:
        secret = apple.client_secret(apple_connection(key_file), BUNDLE_ID)
        assert jwt.get_unverified_header(secret) == {"alg": "ES256", "kid": KEY_ID, "typ": "JWT"}
        claims = jwt.decode(
            secret, client_key.public_key(), algorithms=["ES256"], audience=APPLE_ISSUER
        )
        assert claims["iss"] == TEAM_ID
        assert claims["sub"] == BUNDLE_ID
        assert claims["exp"] - claims["iat"] == 300

    def test_a_missing_key_file_fails_closed_without_naming_it(self, tmp_path: Path) -> None:
        configured = apple_connection(tmp_path / "missing.p8")
        with pytest.raises(Exception) as raised:
            apple.client_secret(configured, SERVICES_ID)
        assert "missing.p8" not in str(raised.value)
        assert getattr(raised.value, "code", None) == "OIDC_PROVIDER_UNREACHABLE"


class TestDiscovery:
    def test_status_lists_apple_with_its_native_availability(self, client, fake_apple) -> None:  # type: ignore[no-untyped-def]
        body = client.get("/api/v1/instance/status").json()
        assert body["oidcConnections"] == [
            {
                "id": CONNECTION,
                "brand": "apple",
                "label": "",
                "nativeAvailable": True,
                "iosAvailable": True,
            }
        ]
        assert SERVICES_ID not in json.dumps(body)


class TestWebFlow:
    def test_authorization_asks_for_a_form_post_without_pkce(self, client, fake_apple) -> None:  # type: ignore[no-untyped-def]
        body = started(client, SIGNUP)
        parameters = dict(httpx.URL(body["authorizationUrl"]).params)
        assert parameters["response_mode"] == "form_post"
        assert parameters["redirect_uri"] == API_RETURN
        assert parameters["scope"] == "name email"
        assert "code_challenge" not in parameters
        assert body["nonce"] is None

    def test_signup_keeps_the_once_sent_name_and_the_relay_address(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple, client_key
    ) -> None:
        state = started(client, SIGNUP)["state"]
        user = json.dumps({"name": {"firstName": "Mara", "lastName": "Sonne"}, "email": RELAY})
        forwarded = client.post(
            RETURN,
            data={"code": "apple-code", "state": state, "user": user},
            follow_redirects=False,
        )
        assert forwarded.status_code == 303
        target = urlsplit(forwarded.headers["location"])
        assert f"{target.scheme}://{target.netloc}{target.path}" == WEB_RETURN
        assert parse_qs(target.query) == {"code": ["apple-code"], "state": [state]}
        assert auth_request(session, state).provider_display_name == "Mara Sonne"

        fake_apple.id_token = fake_apple.sign(
            {
                "sub": "001234.apple-subject",
                "nonce": auth_request(session, state).nonce,
                "email": RELAY,
                "email_verified": "true",
                "is_private_email": "true",
            }
        )
        response = client.post(CALLBACK, json={"code": "apple-code", "state": state})
        assert response.status_code == 201, response.text

        token_request = fake_apple.token_requests[-1]
        assert token_request["client_id"] == SERVICES_ID
        assert token_request["redirect_uri"] == API_RETURN
        assert "code_verifier" not in token_request
        secret = jwt.decode(
            token_request["client_secret"],
            client_key.public_key(),
            algorithms=["ES256"],
            audience=APPLE_ISSUER,
        )
        assert secret["sub"] == SERVICES_ID

        account = session.get(Account, response.json()["account"]["id"])
        assert account is not None
        assert account.display_name == "Mara Sonne"
        address = session.execute(
            select(AccountEmail.email).where(AccountEmail.account_id == account.id)
        ).scalar_one()
        assert address == RELAY
        stored = grants(session)
        assert len(stored) == 1
        assert stored[0].client_id == SERVICES_ID
        assert stored[0].payload.refresh_token == "apple-refresh-token"

    def test_without_a_name_the_account_gets_the_neutral_fallback(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        state = started(client, SIGNUP)["state"]
        fake_apple.id_token = fake_apple.sign(
            {
                "sub": "001234.quiet",
                "nonce": auth_request(session, state).nonce,
                "email": "quiet@example.org",
                "email_verified": True,
            }
        )
        response = client.post(CALLBACK, json={"code": "apple-code", "state": state})
        assert response.status_code == 201, response.text
        account = session.get(Account, response.json()["account"]["id"])
        assert account is not None
        assert "001234" not in account.display_name

    def test_an_unverified_address_cannot_sign_up(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        state = started(client, SIGNUP)["state"]
        fake_apple.id_token = fake_apple.sign(
            {
                "sub": "001234.unverified",
                "nonce": auth_request(session, state).nonce,
                "email": "maybe@example.org",
                "email_verified": "false",
            }
        )
        response = client.post(CALLBACK, json={"code": "apple-code", "state": state})
        assert response.status_code == 422
        assert response.json()["code"] == "OIDC_EMAIL_NOT_VERIFIED"

    def test_a_cancelled_sign_in_forwards_only_the_error(self, client, fake_apple) -> None:  # type: ignore[no-untyped-def]
        state = started(client, SIGNUP)["state"]
        forwarded = client.post(
            RETURN,
            data={"state": state, "error": "user_cancelled_authorize"},
            follow_redirects=False,
        )
        assert forwarded.status_code == 303
        query = parse_qs(urlsplit(forwarded.headers["location"]).query)
        assert query == {"state": [state], "error": ["user_cancelled_authorize"]}

    def test_unsafe_values_are_not_forwarded(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple
    ) -> None:
        state = started(client, SIGNUP)["state"]
        forwarded = client.post(
            RETURN,
            data={"state": state, "code": "a b<script>", "user": "{not json"},
            follow_redirects=False,
        )
        query = parse_qs(urlsplit(forwarded.headers["location"]).query)
        assert query == {"state": [state], "error": ["invalid_request"]}
        assert auth_request(session, state).provider_display_name is None

    def test_the_name_cannot_be_set_on_a_consumed_request(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple
    ) -> None:
        state = started(client, SIGNUP)["state"]
        request = auth_request(session, state)
        request.consumed_at = request.created_at
        session.flush()
        user = json.dumps({"name": {"firstName": "Late"}})
        client.post(
            RETURN, data={"code": "c", "state": state, "user": user}, follow_redirects=False
        )
        assert auth_request(session, state).provider_display_name is None

    def test_the_return_refuses_a_connection_that_is_not_apple(  # type: ignore[no-untyped-def]
        self, client, fake_apple
    ) -> None:
        response = client.post(
            "/api/v1/auth/oidc/other/return", data={"code": "c"}, follow_redirects=False
        )
        assert response.status_code == 422


class TestNativeIos:
    def test_the_sheet_gets_the_nonce_and_its_code_is_exchanged_for_the_bundle_id(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple, client_key
    ) -> None:
        body = started(client, {**SIGNUP, "client": "ios"})
        assert body["nonce"] == auth_request(session, body["state"]).nonce
        fake_apple.id_token = fake_apple.sign(
            {
                "aud": BUNDLE_ID,
                "sub": "001234.ios-subject",
                "nonce": body["nonce"],
                "email": "ios@example.org",
                "email_verified": True,
            }
        )
        response = client.post(
            CALLBACK,
            json={"code": "native", "state": body["state"], "displayName": "  Ida   "},
        )
        assert response.status_code == 201, response.text
        token_request = fake_apple.token_requests[-1]
        assert token_request["client_id"] == BUNDLE_ID
        assert "redirect_uri" not in token_request
        secret = jwt.decode(
            token_request["client_secret"],
            client_key.public_key(),
            algorithms=["ES256"],
            audience=APPLE_ISSUER,
        )
        assert secret["sub"] == BUNDLE_ID
        account = session.get(Account, response.json()["account"]["id"])
        assert account is not None
        assert account.display_name == "Ida"
        assert grants(session)[0].client_id == BUNDLE_ID

    def test_a_token_for_the_web_client_is_refused_on_a_native_flow(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        body = started(client, {**SIGNUP, "client": "ios"})
        fake_apple.id_token = fake_apple.sign(
            {"sub": "001234.x", "nonce": body["nonce"], "email": "x@example.org"}
        )
        response = client.post(CALLBACK, json={"code": "native", "state": body["state"]})
        assert response.status_code == 422
        assert response.json()["code"] == "OIDC_TOKEN_INVALID"

    def test_a_display_name_is_ignored_on_a_web_flow(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        state = started(client, SIGNUP)["state"]
        fake_apple.id_token = fake_apple.sign(
            {
                "sub": "001234.web",
                "nonce": auth_request(session, state).nonce,
                "email": "web@example.org",
                "email_verified": True,
            }
        )
        response = client.post(
            CALLBACK, json={"code": "c", "state": state, "displayName": "Injected"}
        )
        assert response.status_code == 201, response.text
        account = session.get(Account, response.json()["account"]["id"])
        assert account is not None
        assert account.display_name != "Injected"

    def test_ios_is_refused_without_a_bundle_id(  # type: ignore[no-untyped-def]
        self, client, key_file: Path, fake_apple, monkeypatch
    ) -> None:
        settings = Settings(
            environment="test",  # type: ignore[arg-type]
            deployment=Deployment.CLOUD,
            mail_transport=MailTransport.SMTP,
            oidc_connections=[apple_connection(key_file, ios_client_id=None)],
        )
        for target in (oidc, apple, config):
            monkeypatch.setattr(target, "get_settings", lambda: settings)
        response = client.post(START, json={**SIGNUP, "client": "ios"})
        assert response.status_code == 422
        assert response.json()["code"] == "OIDC_CONNECTION_UNKNOWN"


def linked_account(
    session: Session, subject: str = "001234.linked"
) -> tuple[Account, AuthIdentity]:
    account = make_account(session, "Apple Person")
    identity = AuthIdentity(
        account_id=account.id,
        provider=AuthProvider.OIDC.value,
        issuer=APPLE_ISSUER,
        subject=subject,
        connection_id=CONNECTION,
    )
    session.add(identity)
    session.flush()
    apple.keep_grant(
        session,
        apple.get_settings().oidc_connection(CONNECTION),  # type: ignore[arg-type]
        identity=identity,
        client_id=SERVICES_ID,
        refresh_token="kept-token",
    )
    return account, identity


class TestRevocation:
    def test_unlinking_revokes_the_token_at_apple(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple, client_key
    ) -> None:
        account, _ = linked_account(session)
        # A verified address is a second way in, so Apple is not the last method.
        session.add(
            AccountEmail(
                account_id=account.id,
                email="person@example.org",
                is_primary=True,
                verified_at=datetime.now(UTC),
            )
        )
        session.flush()
        headers = auth(sign_in(session, account))
        response = client.delete(f"/api/v1/auth/oidc/{CONNECTION}", headers=headers)
        assert response.status_code == 204, response.text
        assert grants(session)[0].identity_id is None

        assert apple.revoke_pending(session) == 1
        revocation = fake_apple.revocations[-1]
        assert revocation["token"] == "kept-token"
        assert revocation["token_type_hint"] == "refresh_token"
        assert revocation["client_id"] == SERVICES_ID
        jwt.decode(
            revocation["client_secret"],
            client_key.public_key(),
            algorithms=["ES256"],
            audience=APPLE_ISSUER,
        )
        assert grants(session) == []

    def test_account_deletion_leaves_the_token_for_revocation(  # type: ignore[no-untyped-def]
        self, session: Session, fake_apple: FakeApple
    ) -> None:
        account, _ = linked_account(session)
        # Core cleanup removes identities in bulk, as here.
        session.execute(delete(AuthIdentity).where(AuthIdentity.account_id == account.id))
        session.expire_all()
        assert [grant.identity_id for grant in grants(session)] == [None]
        assert apple.revoke_pending(session) == 1
        assert grants(session) == []

    def test_a_failed_revocation_is_retried_and_an_invalid_token_is_dropped(  # type: ignore[no-untyped-def]
        self, session: Session, fake_apple: FakeApple
    ) -> None:
        account, _ = linked_account(session)
        session.execute(delete(AuthIdentity).where(AuthIdentity.account_id == account.id))
        session.expire_all()
        fake_apple.revocation_status = 503
        assert apple.revoke_pending(session) == 0
        assert grants(session)[0].revocation_attempts == 1

        fake_apple.revocation_status = 400
        fake_apple.revocation_error = "invalid_grant"
        assert apple.revoke_pending(session) == 1
        assert grants(session) == []

    def test_a_new_sign_in_replaces_the_kept_token_without_revoking(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        linked_account(session, subject="001234.again")
        state = started(client, {})["state"]
        fake_apple.refresh_token = "newer-token"
        fake_apple.id_token = fake_apple.sign(
            {"sub": "001234.again", "nonce": auth_request(session, state).nonce}
        )
        response = client.post(CALLBACK, json={"code": "c", "state": state})
        assert response.status_code == 201, response.text
        assert [grant.payload.refresh_token for grant in grants(session)] == ["newer-token"]
        assert fake_apple.revocations == []


class TestNotifications:
    def notify(self, client, fake_apple: FakeApple, event: dict[str, Any], **claims: Any):  # type: ignore[no-untyped-def]
        token = fake_apple.sign({"events": json.dumps(event), "jti": "n1", **claims})
        return client.post(NOTIFICATIONS, json={"payload": token})

    def test_consent_revocation_removes_the_identity_and_forgets_the_token(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        _, identity = linked_account(session, subject="001234.revoked")
        identity_id = identity.id
        response = self.notify(
            client, fake_apple, {"type": "consent-revoked", "sub": "001234.revoked"}
        )
        assert response.status_code == 200, response.text
        session.expire_all()
        assert session.get(AuthIdentity, identity_id) is None
        assert grants(session) == []
        assert fake_apple.revocations == []

    def test_apple_account_deletion_removes_the_identity(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        _, identity = linked_account(session, subject="001234.gone")
        identity_id = identity.id
        response = self.notify(
            client, fake_apple, {"type": "account-delete", "sub": "001234.gone"}, aud=BUNDLE_ID
        )
        assert response.status_code == 200, response.text
        session.expire_all()
        assert session.get(AuthIdentity, identity_id) is None

    def test_relay_changes_are_acknowledged_without_change(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        _, identity = linked_account(session, subject="001234.relay")
        response = self.notify(
            client,
            fake_apple,
            {"type": "email-disabled", "sub": "001234.relay", "email": RELAY},
        )
        assert response.status_code == 200
        assert session.get(AuthIdentity, identity.id) is not None
        assert len(grants(session)) == 1

    def test_a_forged_notification_is_refused(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple
    ) -> None:
        _, identity = linked_account(session, subject="001234.target")
        forger = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        token = jwt.encode(
            {
                "iss": APPLE_ISSUER,
                "aud": SERVICES_ID,
                "iat": int(datetime.now(UTC).timestamp()),
                "events": json.dumps({"type": "consent-revoked", "sub": "001234.target"}),
            },
            forger,
            algorithm="RS256",
            headers={"kid": "apple-key"},
        )
        response = client.post(NOTIFICATIONS, json={"payload": token})
        assert response.status_code == 422
        assert session.get(AuthIdentity, identity.id) is not None

    def test_a_notification_for_another_app_is_refused(  # type: ignore[no-untyped-def]
        self, client, fake_apple: FakeApple
    ) -> None:
        response = self.notify(
            client, fake_apple, {"type": "consent-revoked", "sub": "x"}, aud="com.other.app"
        )
        assert response.status_code == 422


class TestRecentAuthentication:
    @pytest.fixture
    def context(self, session: Session):  # type: ignore[no-untyped-def]
        account, _ = linked_account(session, subject="001234.recent")
        return account, auth(sign_in(session, account))

    def test_ios_capabilities_offer_apple(self, client, fake_apple, context) -> None:  # type: ignore[no-untyped-def]
        _, headers = context
        response = client.get(
            "/api/v1/auth/recent-authentication/account-deletion?client=ios",
            headers=headers,
        )
        assert response.status_code == 200, response.text
        assert response.json()["oidcConnections"] == [CONNECTION]

    def test_the_ios_sheet_confirms_the_deletion(  # type: ignore[no-untyped-def]
        self, client, session: Session, fake_apple: FakeApple, context
    ) -> None:
        _, headers = context
        start = client.post(f"{RECENT_START}?client=ios", headers=headers)
        assert start.status_code == 201, start.text
        body = start.json()
        assert body["nonce"]
        stored = session.execute(
            select(RecentAuthenticationOidcRequest).where(
                RecentAuthenticationOidcRequest.state_hash == hash_token(body["state"])
            )
        ).scalar_one()
        assert stored.native_client_id == BUNDLE_ID
        fake_apple.id_token = fake_apple.sign(
            {
                "aud": BUNDLE_ID,
                "sub": "001234.recent",
                "nonce": body["nonce"],
                "auth_time": int(datetime.now(UTC).timestamp()),
            }
        )
        response = client.post(
            RECENT_CALLBACK, json={"code": "native", "state": body["state"]}, headers=headers
        )
        assert response.status_code == 200, response.text
        assert fake_apple.token_requests[-1]["client_id"] == BUNDLE_ID
