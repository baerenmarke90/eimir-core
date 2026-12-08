"""App Store adapter: signed-data verification, state mapping, transport, config.

Apple's own ``SignedDataVerifier`` runs unmodified against a throwaway test
root (``tests/support/app_store.py``); only the trust anchor differs from
production. The App Store Server API is an ``httpx.MockTransport``.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import pytest
from appstoreserverlibrary.signed_data_verifier import (
    VerificationException,
    VerificationStatus,
)
from cryptography.hazmat.primitives.asymmetric import ec
from pydantic import ValidationError

from eimir.billing import app_store
from eimir.billing.app_store import AppStoreAdapter, build_environments, products_from
from eimir.billing.models import StoreChannel
from eimir.billing.store import StoreProviderError, StorePurchaseInvalidError, token_reference
from eimir.config import Deployment, Settings
from eimir.entitlements.models import EntitlementStatus
from tests.support.app_store import (
    APP_APPLE_ID,
    BUNDLE_ID,
    MONTHLY,
    YEARLY,
    FakeApple,
    notification,
    renewal,
    status_response,
    transaction,
    write_signing_key,
)

ORIGINAL = "2000000000000001"
PRODUCTION_HOST = "api.storekit.apple.com"
SANDBOX_HOST = "api.storekit-sandbox.apple.com"
Handler = Callable[[httpx.Request], httpx.Response]


def later(days: float = 20) -> datetime:
    return datetime.now(UTC) + timedelta(days=days)


def settings_for(tmp_path: Path, apple: FakeApple, **overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "deployment": Deployment.CLOUD,
        "billing_app_store_bundle_id": BUNDLE_ID,
        "billing_app_store_app_apple_id": APP_APPLE_ID,
        "billing_app_store_issuer_id": "57246542-96fe-1a63-e053-0824d011072a",
        "billing_app_store_key_id": "2X9R4HXF34",
        "billing_app_store_private_key_file": str(write_signing_key(tmp_path)),
        "billing_app_store_root_certificate_file": str(apple.write_root(tmp_path)),
    }
    values.update(overrides)
    return Settings(**values)


def adapter_for(
    tmp_path: Path, apple: FakeApple, handler: Handler, **overrides: Any
) -> AppStoreAdapter:
    settings = settings_for(tmp_path, apple, **overrides)
    return AppStoreAdapter(
        products=products_from(settings),
        environments=build_environments(
            settings, transport=httpx.MockTransport(handler), online_checks=False
        ),
    )


def json_response(status: int, body: dict[str, Any]) -> httpx.Response:
    return httpx.Response(
        status, content=json.dumps(body).encode(), headers={"content-type": "application/json"}
    )


@pytest.fixture
def apple() -> FakeApple:
    return FakeApple.create()


def test_verify_maps_an_active_subscription_and_signs_the_request(
    tmp_path: Path, apple: FakeApple
) -> None:
    token = str(uuid4())
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return json_response(
            200,
            status_response(
                apple,
                [(1, transaction(token=token.upper(), expires=later()), renewal())],
            ),
        )

    verified = adapter_for(tmp_path, apple, handler).verify(ORIGINAL)

    assert verified.store is StoreChannel.APP_STORE
    assert verified.status is EntitlementStatus.ACTIVE
    assert verified.reference == token_reference(StoreChannel.APP_STORE, ORIGINAL)
    # StoreKit reports upper-case UUIDs; the binding is case-insensitive.
    assert str(verified.purchase_reference) == token
    assert verified.plan_id == "yearly"
    assert verified.product_id == YEARLY
    assert verified.auto_renewing is True
    assert verified.acknowledged is True
    assert verified.test_purchase is False
    assert len(seen) == 1
    request = seen[0]
    assert request.url.host == PRODUCTION_HOST
    assert request.url.path == f"/inApps/v1/subscriptions/{ORIGINAL}"
    assert request.headers["authorization"].startswith("Bearer ")


@pytest.mark.parametrize(
    ("status", "extra", "expected"),
    [
        (1, {}, EntitlementStatus.ACTIVE),
        (1, {"offerType": 1, "offerDiscountType": "FREE_TRIAL"}, EntitlementStatus.TRIAL),
        # A paid introductory offer is a normal paid period, not a trial.
        (1, {"offerType": 1, "offerDiscountType": "PAY_UP_FRONT"}, EntitlementStatus.ACTIVE),
        (2, {}, EntitlementStatus.EXPIRED),
        # Billing retry has no access by Apple's definition.
        (3, {}, EntitlementStatus.EXPIRED),
        (4, {}, EntitlementStatus.GRACE_PERIOD),
        (5, {}, EntitlementStatus.EXPIRED),
    ],
)
def test_subscription_status_mapping(
    status: int, extra: dict[str, Any], expected: EntitlementStatus
) -> None:
    from appstoreserverlibrary.models.JWSTransactionDecodedPayload import (
        JWSTransactionDecodedPayload,
    )
    from appstoreserverlibrary.models.LibraryUtility import _get_cattrs_converter

    decoded = _get_cattrs_converter(JWSTransactionDecodedPayload).structure(
        transaction(expires=later(), **extra), JWSTransactionDecodedPayload
    )
    verified = app_store.subscription_from(
        decoded, None, status, plan=app_store.StorePlan.MONTHLY, sandbox=False
    )
    assert verified.status is expected


def test_grace_period_extends_access_and_refund_ends_it(tmp_path: Path, apple: FakeApple) -> None:
    grace_until = later(16)
    revoked_at = datetime.now(UTC) - timedelta(hours=1)
    answers = iter(
        [
            status_response(
                apple,
                [
                    (
                        4,
                        transaction(expires=later(-1)),
                        renewal(gracePeriodExpiresDate=int(grace_until.timestamp() * 1000)),
                    )
                ],
            ),
            status_response(
                apple,
                [
                    (
                        5,
                        transaction(
                            expires=later(),
                            revocationDate=int(revoked_at.timestamp() * 1000),
                            revocationReason=0,
                        ),
                        renewal(auto_renew=0),
                    )
                ],
            ),
        ]
    )
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, next(answers)))

    grace = adapter.verify(ORIGINAL)
    assert grace.status is EntitlementStatus.GRACE_PERIOD
    assert grace.expires_at is not None
    assert abs((grace.expires_at - grace_until).total_seconds()) < 1

    refunded = adapter.verify(ORIGINAL)
    assert refunded.status is EntitlementStatus.EXPIRED
    assert refunded.auto_renewing is False
    # Access ends at Apple's revocation time, not at the paid period's end.
    assert refunded.expires_at is not None
    assert abs((refunded.expires_at - revoked_at).total_seconds()) < 1


def test_past_expiry_never_grants_even_if_apple_says_active(
    tmp_path: Path, apple: FakeApple
) -> None:
    body = status_response(apple, [(1, transaction(expires=later(-1)), renewal())])
    verified = adapter_for(tmp_path, apple, lambda request: json_response(200, body)).verify(
        ORIGINAL
    )
    assert verified.status is EntitlementStatus.EXPIRED


def test_only_configured_products_count(tmp_path: Path, apple: FakeApple) -> None:
    foreign = status_response(
        apple, [(1, transaction(product="other_app_sub", expires=later()), renewal())]
    )
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, foreign))
    with pytest.raises(StorePurchaseInvalidError):
        adapter.verify(ORIGINAL)

    mixed = status_response(
        apple,
        [
            (2, transaction(product=MONTHLY, expires=later(-30)), None),
            (1, transaction(product=YEARLY, expires=later(200)), renewal()),
        ],
    )
    verified = adapter_for(tmp_path, apple, lambda request: json_response(200, mixed)).verify(
        ORIGINAL
    )
    assert verified.product_id == YEARLY
    assert verified.status is EntitlementStatus.ACTIVE


def test_data_not_signed_by_the_trusted_root_is_rejected(tmp_path: Path, apple: FakeApple) -> None:
    impostor = FakeApple.create()
    body = status_response(impostor, [(1, transaction(expires=later()), renewal())])
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, body))
    with pytest.raises(StoreProviderError) as raised:
        adapter.verify(ORIGINAL)
    assert raised.value.code == "APP_STORE_SIGNATURE_INVALID"
    assert raised.value.retryable is False


def test_a_signature_by_a_key_outside_the_chain_is_rejected(
    tmp_path: Path, apple: FakeApple
) -> None:
    body = status_response(apple, [(1, transaction(expires=later()), None)])
    stranger = ec.generate_private_key(ec.SECP256R1())
    body["data"][0]["lastTransactions"][0]["signedTransactionInfo"] = apple.sign(
        transaction(expires=later()), key=stranger
    )
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, body))
    with pytest.raises(StoreProviderError, match="APP_STORE_SIGNATURE_INVALID"):
        adapter.verify(ORIGINAL)


def test_another_apps_transaction_is_rejected(tmp_path: Path, apple: FakeApple) -> None:
    body = status_response(
        apple, [(1, transaction(bundle_id="com.example.other", expires=later()), None)]
    )
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, body))
    with pytest.raises(StoreProviderError, match="APP_STORE_SIGNATURE_INVALID"):
        adapter.verify(ORIGINAL)


def test_production_falls_back_to_the_sandbox_for_app_review(
    tmp_path: Path, apple: FakeApple
) -> None:
    hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        if request.url.host == PRODUCTION_HOST:
            return json_response(
                404, {"errorCode": 4040010, "errorMessage": "Transaction id not found."}
            )
        return json_response(
            200,
            status_response(
                apple,
                [
                    (
                        1,
                        transaction(expires=later(), environment="Sandbox"),
                        renewal(environment="Sandbox"),
                    )
                ],
                environment="Sandbox",
            ),
        )

    verified = adapter_for(tmp_path, apple, handler).verify(ORIGINAL)
    assert hosts == [PRODUCTION_HOST, SANDBOX_HOST]
    assert verified.test_purchase is True
    assert verified.status is EntitlementStatus.ACTIVE

    hosts.clear()
    strict = adapter_for(tmp_path, apple, handler, billing_app_store_accept_sandbox=False)
    with pytest.raises(StorePurchaseInvalidError):
        strict.verify(ORIGINAL)
    assert hosts == [PRODUCTION_HOST]


def test_sandbox_data_is_rejected_by_the_production_verifier(
    tmp_path: Path, apple: FakeApple
) -> None:
    # A production answer that carries sandbox-signed data is not trusted.
    body = status_response(apple, [(1, transaction(expires=later(), environment="Sandbox"), None)])
    adapter = adapter_for(
        tmp_path,
        apple,
        lambda request: json_response(200, body),
        billing_app_store_accept_sandbox=False,
    )
    with pytest.raises(StoreProviderError, match="APP_STORE_SIGNATURE_INVALID"):
        adapter.verify(ORIGINAL)


JSON = {"content-type": "application/json"}
APPLE_ERROR = {"errorCode": 5000000, "errorMessage": "x"}


@pytest.mark.parametrize(
    ("response", "expected", "retryable"),
    [
        (json_response(401, {}), "APP_STORE_AUTH_REJECTED", False),
        (json_response(429, APPLE_ERROR), "APP_STORE_UNAVAILABLE", True),
        (json_response(500, APPLE_ERROR), "APP_STORE_UNAVAILABLE", True),
        (
            httpx.Response(200, content=b"not json", headers=JSON),
            "APP_STORE_RESPONSE_INVALID",
            True,
        ),
        (httpx.Response(200, content=b"x" * (513 * 1024)), "APP_STORE_RESPONSE_INVALID", True),
    ],
)
def test_store_failures_map_to_fixed_codes(
    tmp_path: Path, apple: FakeApple, response: httpx.Response, expected: str, retryable: bool
) -> None:
    adapter = adapter_for(tmp_path, apple, lambda request: response)
    with pytest.raises(StoreProviderError) as raised:
        adapter.verify(ORIGINAL)
    assert raised.value.code == expected
    assert raised.value.retryable is retryable
    assert ORIGINAL not in str(raised.value)


def test_network_errors_are_retryable(tmp_path: Path, apple: FakeApple) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("boom", request=request)

    with pytest.raises(StoreProviderError) as raised:
        adapter_for(tmp_path, apple, handler).verify(ORIGINAL)
    assert raised.value.code == "APP_STORE_UNAVAILABLE"
    assert raised.value.retryable is True


@pytest.mark.parametrize("token", ["", "abc", "1" * 33, "12 34", "../1", "1/2"])
def test_only_transaction_ids_reach_apple(tmp_path: Path, apple: FakeApple, token: str) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("No request expected.")

    with pytest.raises(StorePurchaseInvalidError):
        adapter_for(tmp_path, apple, handler).verify(token)


def test_the_client_refuses_every_other_api_call(tmp_path: Path, apple: FakeApple) -> None:
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, {}))
    client = adapter._environments[0].client
    with pytest.raises(StoreProviderError, match="APP_STORE_TARGET_BLOCKED"):
        client.get_transaction_info(ORIGINAL)


def test_notifications_are_verified_and_decoded(tmp_path: Path, apple: FakeApple) -> None:
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, {}))
    decoded = adapter.decode_notification(
        notification(
            apple,
            "DID_RENEW",
            signed_transaction=transaction(expires=later(), product=MONTHLY),
        )
    )
    assert decoded.notification_type == "DID_RENEW"
    assert decoded.original_transaction_id == ORIGINAL
    assert decoded.product_id == MONTHLY

    test = adapter.decode_notification(notification(apple, "TEST"))
    assert test.notification_type == "TEST"
    assert test.original_transaction_id is None

    sandbox = adapter.decode_notification(
        notification(
            apple,
            "SUBSCRIBED",
            subtype="INITIAL_BUY",
            environment="Sandbox",
            signed_transaction=transaction(expires=later(), environment="Sandbox"),
        )
    )
    assert sandbox.subtype == "INITIAL_BUY"
    assert sandbox.original_transaction_id == ORIGINAL


@pytest.mark.parametrize(
    "forge",
    [
        lambda apple: notification(FakeApple.create(), "DID_RENEW"),
        lambda apple: notification(apple, "DID_RENEW", bundle_id="com.example.other"),
        lambda apple: notification(apple, "DID_RENEW", app_apple_id=1),
        lambda apple: notification(apple, "DID_RENEW", app_apple_id=None),
        lambda apple: "not-a-jws",
        lambda apple: "",
    ],
)
def test_forged_or_foreign_notifications_are_rejected(
    tmp_path: Path, apple: FakeApple, forge: Callable[[FakeApple], str]
) -> None:
    adapter = adapter_for(tmp_path, apple, lambda request: json_response(200, {}))
    with pytest.raises(VerificationException):
        adapter.decode_notification(forge(apple))


def test_sandbox_notifications_need_the_sandbox_fallback(tmp_path: Path, apple: FakeApple) -> None:
    adapter = adapter_for(
        tmp_path,
        apple,
        lambda request: json_response(200, {}),
        billing_app_store_accept_sandbox=False,
    )
    with pytest.raises(VerificationException) as raised:
        adapter.decode_notification(notification(apple, "TEST", environment="Sandbox"))
    assert raised.value.status is VerificationStatus.INVALID_ENVIRONMENT


def test_sandbox_only_configuration(tmp_path: Path, apple: FakeApple) -> None:
    hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        return json_response(
            200,
            status_response(
                apple,
                [(1, transaction(expires=later(), environment="Sandbox"), None)],
                environment="Sandbox",
            ),
        )

    adapter = adapter_for(
        tmp_path,
        apple,
        handler,
        billing_app_store_environment="sandbox",
        billing_app_store_app_apple_id=None,
    )
    assert adapter.verify(ORIGINAL).test_purchase is True
    assert hosts == [SANDBOX_HOST]


def test_credentials_and_root_must_be_valid_files(tmp_path: Path) -> None:
    bad_key = tmp_path / "key.p8"
    bad_key.write_text("-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----\n")
    with pytest.raises(StoreProviderError, match="APP_STORE_CREDENTIALS_INVALID"):
        app_store.load_signing_key(str(bad_key))
    with pytest.raises(StoreProviderError, match="APP_STORE_CREDENTIALS_INVALID"):
        app_store.load_signing_key(str(tmp_path / "missing.p8"))
    rsa_like = ec.generate_private_key(ec.SECP384R1())
    from cryptography.hazmat.primitives import serialization

    wrong_curve = tmp_path / "p384.p8"
    wrong_curve.write_bytes(
        rsa_like.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    with pytest.raises(StoreProviderError, match="APP_STORE_CREDENTIALS_INVALID"):
        app_store.load_signing_key(str(wrong_curve))

    apple = FakeApple.create()
    der = apple.write_root(tmp_path)
    assert app_store.load_root_certificate(str(der)) == apple.root_der
    pem = tmp_path / "root.pem"
    pem.write_bytes(apple.root.public_bytes(serialization.Encoding.PEM))
    assert app_store.load_root_certificate(str(pem)) == apple.root_der
    leaf = tmp_path / "leaf.cer"
    leaf.write_bytes(apple.leaf.public_bytes(serialization.Encoding.DER))
    with pytest.raises(StoreProviderError, match="APP_STORE_ROOT_CERTIFICATE_INVALID"):
        app_store.load_root_certificate(str(leaf))


ABSOLUTE = str(Path("/run/secrets/app-store.p8").absolute())
ROOT = str(Path("/run/secrets/AppleRootCA-G3.cer").absolute())
COMPLETE: dict[str, Any] = {
    "billing_app_store_bundle_id": BUNDLE_ID,
    "billing_app_store_app_apple_id": APP_APPLE_ID,
    "billing_app_store_issuer_id": "57246542-96fe-1a63-e053-0824d011072a",
    "billing_app_store_key_id": "2X9R4HXF34",
    "billing_app_store_private_key_file": ABSOLUTE,
    "billing_app_store_root_certificate_file": ROOT,
}


def test_app_store_settings_are_cloud_only_and_complete() -> None:
    assert not Settings(deployment=Deployment.CLOUD).app_store_billing_configured
    with pytest.raises(ValidationError, match="Cloud channel"):
        Settings(deployment=Deployment.SELF_HOSTED, **COMPLETE)
    with pytest.raises(ValidationError, match="requires"):
        Settings(deployment=Deployment.CLOUD, billing_app_store_bundle_id=BUNDLE_ID)
    with pytest.raises(ValidationError, match="APP_APPLE_ID is required"):
        Settings(
            deployment=Deployment.CLOUD,
            **{**COMPLETE, "billing_app_store_app_apple_id": None},
        )
    for field, value, message in [
        ("billing_app_store_key_id", "key", "10-character"),
        ("billing_app_store_issuer_id", "issuer", "issuer UUID"),
        ("billing_app_store_bundle_id", "eimir", "BUNDLE_ID is invalid"),
        ("billing_app_store_private_key_file", "key.p8", "absolute"),
        ("billing_app_store_monthly_product_id", "eimir pro", "product IDs are invalid"),
        ("billing_app_store_yearly_product_id", "eimir_pro_monthly", "must differ"),
    ]:
        with pytest.raises(ValidationError, match=message):
            Settings(deployment=Deployment.CLOUD, **{**COMPLETE, field: value})
    settings = Settings(deployment=Deployment.CLOUD, **COMPLETE)
    assert settings.app_store_billing_configured
    assert settings.billing_app_store_environment == "production"
    assert settings.billing_app_store_accept_sandbox is True
    assert products_from(settings) == {
        "eimir_pro_monthly": app_store.StorePlan.MONTHLY,
        "eimir_pro_yearly": app_store.StorePlan.YEARLY,
    }
    sandbox = Settings(
        deployment=Deployment.CLOUD,
        **{
            **COMPLETE,
            "billing_app_store_app_apple_id": None,
            "billing_app_store_environment": "sandbox",
        },
    )
    assert sandbox.app_store_billing_configured


def test_the_deployment_defaults_keep_app_store_billing_off(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A production Compose passes every App Store setting, unset ones as "".
    for name, value in {
        "BUNDLE_ID": "",
        "APP_APPLE_ID": "",
        "ISSUER_ID": "",
        "KEY_ID": "",
        "PRIVATE_KEY_FILE": "",
        "ROOT_CERTIFICATE_FILE": "",
        "ENVIRONMENT": "production",
        "ACCEPT_SANDBOX": "true",
        "MONTHLY_PRODUCT_ID": "eimir_pro_monthly",
        "YEARLY_PRODUCT_ID": "eimir_pro_yearly",
    }.items():
        monkeypatch.setenv(f"EIMIR_BILLING_APP_STORE_{name}", value)
    settings = Settings(deployment=Deployment.CLOUD)
    assert settings.billing_app_store_app_apple_id is None
    assert not settings.app_store_billing_configured
    monkeypatch.setenv("EIMIR_BILLING_APP_STORE_APP_APPLE_ID", "6700000001")
    # A real value is still parsed, and alone it is an incomplete configuration.
    with pytest.raises(ValidationError, match="requires"):
        Settings(deployment=Deployment.CLOUD)
