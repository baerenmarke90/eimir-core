"""Apple App Store adapter: purchase verification and notification decoding.

Slice 2 of the billing strategy. Apple's App Store Server API is the only
source of subscription truth; the app's purchase result and App Store Server
Notifications V2 are triggers to ask Apple, never proof on their own.

- Signed data: every transaction, renewal info and notification is a JWS that
  Apple's official ``app-store-server-library`` verifies against Apple's root
  certificate (x5c chain, Apple OIDs, optional OCSP). No JOSE handling here.
- API: the library signs the request token and structures the response. Its
  HTTP hook is replaced by a bounded ``httpx`` call: one fixed path, no
  redirects, no proxy environment, limited response size. Failures map to
  fixed codes; Apple's text and transaction identifiers never reach logs.
- Environments: App Review and TestFlight purchase in Apple's sandbox, also
  against the production server. When enabled, a production adapter falls
  back to the sandbox as Apple recommends and marks such purchases as tests.
"""

from __future__ import annotations

import base64
import re
import stat
import threading
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import requests
from appstoreserverlibrary.api_client import APIException, AppStoreServerAPIClient
from appstoreserverlibrary.models.Environment import Environment
from appstoreserverlibrary.models.JWSRenewalInfoDecodedPayload import (
    JWSRenewalInfoDecodedPayload,
)
from appstoreserverlibrary.models.JWSTransactionDecodedPayload import (
    JWSTransactionDecodedPayload,
)
from appstoreserverlibrary.models.StatusResponse import StatusResponse
from appstoreserverlibrary.signed_data_verifier import (
    SignedDataVerifier,
    VerificationException,
    VerificationStatus,
)
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from eimir.billing.models import StoreChannel, StorePlan
from eimir.billing.store import (
    StoreProviderError,
    StorePurchaseInvalidError,
    VerifiedStoreSubscription,
    token_reference,
)
from eimir.config import Settings
from eimir.core import clock
from eimir.entitlements.models import EntitlementStatus

_STATUS_PATH = "/inApps/v1/subscriptions/"
_MAX_RESPONSE_BYTES = 512 * 1024
_MAX_FILE_BYTES = 16 * 1024
_MAX_SIGNED_PAYLOAD = 64 * 1024
_TIMEOUT = httpx.Timeout(10.0, connect=5.0)
_TRANSACTION_ID = re.compile(r"[0-9]{1,32}")
# Apple API error codes for an identifier this environment does not know.
_NOT_FOUND_ERRORS = frozenset({4040010, 4040005})

# Get All Subscription Statuses: 1 active, 2 expired, 3 billing retry,
# 4 billing grace period, 5 revoked (refunded or Family Sharing revoked).
_ACTIVE, _EXPIRED, _BILLING_RETRY, _GRACE, _REVOKED = 1, 2, 3, 4, 5
_KNOWN_STATUSES = frozenset({_ACTIVE, _EXPIRED, _BILLING_RETRY, _GRACE, _REVOKED})
_INTRODUCTORY_OFFER = 1
_AUTO_RENEW_ON = 1

# Notification types that report a refund or revocation of access.
REVOKING_NOTIFICATIONS = frozenset({"REFUND", "REVOKE"})


def valid_transaction_id(value: str) -> bool:
    return _TRANSACTION_ID.fullmatch(value) is not None


def _millis(value: object) -> datetime | None:
    if not isinstance(value, int) or isinstance(value, bool) or not 0 < value < 10**14:
        return None
    return datetime.fromtimestamp(value / 1000, tz=UTC)


def _reference(value: object) -> UUID | None:
    # StoreKit reports the token as an upper-case UUID string; compare
    # canonically so that case never decides about a binding.
    if not isinstance(value, str) or len(value) != 36:
        return None
    try:
        return UUID(value)
    except ValueError:
        return None


def subscription_from(
    transaction: JWSTransactionDecodedPayload,
    renewal: JWSRenewalInfoDecodedPayload | None,
    raw_status: int | None,
    *,
    plan: StorePlan,
    sandbox: bool,
    at: datetime | None = None,
) -> VerifiedStoreSubscription:
    """Reduce verified Apple data to the normalized lifecycle.

    The grant follows Apple's subscription status. Billing retry has no access
    by Apple's definition and maps to ``EXPIRED`` until Apple reports a
    recovered payment. A refund or revocation ends access at Apple's revocation
    time; it is not terminal for the grant, because Apple keeps the same
    original transaction when the customer subscribes again later.
    """
    if raw_status not in _KNOWN_STATUSES:
        raise StoreProviderError("APP_STORE_RESPONSE_INVALID", retryable=False)
    original = transaction.originalTransactionId
    if not isinstance(original, str) or not valid_transaction_id(original):
        raise StoreProviderError("APP_STORE_RESPONSE_INVALID", retryable=False)
    current = clock.ensure_utc(at) if at is not None else clock.now()
    expires_at = _millis(transaction.expiresDate)
    revoked_at = _millis(transaction.revocationDate)
    if raw_status == _GRACE and renewal is not None:
        grace_until = _millis(renewal.gracePeriodExpiresDate)
        if grace_until is not None and (expires_at is None or grace_until > expires_at):
            expires_at = grace_until

    status: EntitlementStatus
    if raw_status == _REVOKED or revoked_at is not None:
        status = EntitlementStatus.EXPIRED
        if revoked_at is not None and (expires_at is None or revoked_at < expires_at):
            expires_at = revoked_at
    elif raw_status in {_EXPIRED, _BILLING_RETRY} or expires_at is None or expires_at <= current:
        status = EntitlementStatus.EXPIRED
    elif raw_status == _GRACE:
        status = EntitlementStatus.GRACE_PERIOD
    elif (
        transaction.rawOfferType == _INTRODUCTORY_OFFER
        and transaction.rawOfferDiscountType == "FREE_TRIAL"
    ):
        status = EntitlementStatus.TRIAL
    else:
        status = EntitlementStatus.ACTIVE

    return VerifiedStoreSubscription(
        store=StoreChannel.APP_STORE,
        reference=token_reference(StoreChannel.APP_STORE, original),
        purchase_reference=_reference(transaction.appAccountToken),
        product_id=str(transaction.productId),
        plan_id=plan.value,
        status=status,
        started_at=_millis(transaction.originalPurchaseDate),
        expires_at=expires_at,
        auto_renewing=renewal is not None and renewal.rawAutoRenewStatus == _AUTO_RENEW_ON,
        # Apple has no acknowledgement step; StoreKit finishes on the device.
        acknowledged=True,
        test_purchase=sandbox,
    )


def _read_bounded(path_value: str) -> bytes:
    path = Path(path_value)
    if not stat.S_ISREG(path.stat().st_mode):
        raise ValueError("Not a regular file.")
    with path.open("rb") as source:
        content = source.read(_MAX_FILE_BYTES + 1)
    if len(content) > _MAX_FILE_BYTES:
        raise ValueError("Oversized file.")
    return content


def load_signing_key(path_value: str) -> bytes:
    """Validate the In-App Purchase key (.p8, P-256) without exposing it."""
    try:
        content = _read_bounded(path_value)
        loaded = serialization.load_pem_private_key(content, password=None)
        if not isinstance(loaded, ec.EllipticCurvePrivateKey):
            raise ValueError("Not an elliptic-curve key.")
        if not isinstance(loaded.curve, ec.SECP256R1):
            raise ValueError("Not a P-256 key.")
        return content
    except Exception:
        # Neither the library exception nor file content may escape.
        raise StoreProviderError("APP_STORE_CREDENTIALS_INVALID", retryable=False) from None


_PEM_HEADER = b"-----BEGIN CERTIFICATE-----\n"
_PEM_FOOTER = b"-----END CERTIFICATE-----\n"


def certificate_bytes(certificate: x509.Certificate) -> bytes:
    """The binary ASN.1 form of a certificate, as Apple ships and verifies it.

    Derived from the PEM body (base64 of the same bytes).
    """
    pem = certificate.public_bytes(serialization.Encoding.PEM)
    body = b"".join(line for line in pem.splitlines() if not line.startswith(b"-----"))
    return base64.b64decode(body)


def load_root_certificate(path_value: str) -> bytes:
    """Read Apple's root certificate (binary `.cer` or PEM) in its binary form."""
    try:
        content = _read_bounded(path_value)
        if not content.lstrip().startswith(b"-----BEGIN"):
            content = _PEM_HEADER + base64.encodebytes(content) + _PEM_FOOTER
        certificate = x509.load_pem_x509_certificate(content)
        constraints = certificate.extensions.get_extension_for_class(x509.BasicConstraints)
        if not constraints.value.ca:
            raise ValueError("Not a CA certificate.")
        return certificate_bytes(certificate)
    except Exception:
        raise StoreProviderError("APP_STORE_ROOT_CERTIFICATE_INVALID", retryable=False) from None


class BoundedAppStoreClient(AppStoreServerAPIClient):
    """The official client with its HTTP hook restricted to one read endpoint."""

    def __init__(
        self,
        *,
        signing_key: bytes,
        key_id: str,
        issuer_id: str,
        bundle_id: str,
        environment: Environment,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        super().__init__(
            signing_key=signing_key,
            key_id=key_id,
            issuer_id=issuer_id,
            bundle_id=bundle_id,
            environment=environment,
        )
        self._transport = transport

    def _execute_request(
        self,
        method: str,
        url: str,
        params: Mapping[str, Any],
        headers: Mapping[str, str],
        json: Any,
        data: bytes | None,
    ) -> requests.Response:
        prefix = self._get_full_url(_STATUS_PATH)
        if (
            method != "GET"
            or not url.startswith(prefix)
            or not valid_transaction_id(url[len(prefix) :])
            or json is not None
            or data is not None
        ):
            raise StoreProviderError("APP_STORE_TARGET_BLOCKED", retryable=False)
        try:
            with (
                httpx.Client(
                    transport=self._transport,
                    timeout=_TIMEOUT,
                    trust_env=False,
                    follow_redirects=False,
                ) as client,
                client.stream(
                    "GET", url, params=dict(params) or None, headers=dict(headers)
                ) as response,
            ):
                content = bytearray()
                for chunk in response.iter_bytes():
                    content.extend(chunk)
                    if len(content) > _MAX_RESPONSE_BYTES:
                        raise StoreProviderError("APP_STORE_RESPONSE_INVALID")
                result = requests.Response()
                result.status_code = response.status_code
                content_type = response.headers.get("content-type", "")
                if content_type:
                    # The library compares the bare media type.
                    result.headers["content-type"] = content_type.split(";")[0].strip()
                result._content = bytes(content)
                return result
        except httpx.HTTPError:
            raise StoreProviderError("APP_STORE_UNAVAILABLE") from None


@dataclass(frozen=True)
class AppStoreEnvironment:
    """One Apple environment: its verifier and its API client."""

    verifier: SignedDataVerifier
    client: AppStoreServerAPIClient
    sandbox: bool


@dataclass(frozen=True)
class AppStoreNotification:
    notification_type: str
    subtype: str | None
    # ``None`` for notifications without a subscription transaction (TEST).
    original_transaction_id: str | None
    product_id: str | None


def _verification_error(error: VerificationException) -> StoreProviderError:
    return StoreProviderError(
        "APP_STORE_SIGNATURE_INVALID",
        retryable=error.status is VerificationStatus.RETRYABLE_VERIFICATION_FAILURE,
    )


class AppStoreAdapter:
    """``StoreAdapter`` for App Store auto-renewable subscriptions.

    The purchase token is a StoreKit transaction identifier (any transaction
    of the subscription); Apple's status endpoint answers for the whole
    subscription, identified by its original transaction.
    """

    store = StoreChannel.APP_STORE

    def __init__(
        self,
        *,
        products: Mapping[str, StorePlan],
        environments: Sequence[AppStoreEnvironment],
    ) -> None:
        if not environments:
            raise ValueError("At least one App Store environment is required.")
        self.products = dict(products)
        self._environments = tuple(environments)

    @classmethod
    def from_settings(cls, settings: Settings) -> AppStoreAdapter:
        return _cached_adapter(settings)

    def _statuses(self, environment: AppStoreEnvironment, transaction_id: str) -> StatusResponse:
        try:
            return environment.client.get_all_subscription_statuses(transaction_id)
        except APIException as error:
            if error.http_status_code == 404 or error.raw_api_error in _NOT_FOUND_ERRORS:
                raise StorePurchaseInvalidError("APP_STORE_PURCHASE_UNKNOWN") from None
            if error.http_status_code == 400:
                raise StorePurchaseInvalidError("APP_STORE_TRANSACTION_INVALID") from None
            if error.http_status_code in {401, 403}:
                raise StoreProviderError("APP_STORE_AUTH_REJECTED", retryable=False) from None
            raise StoreProviderError("APP_STORE_UNAVAILABLE") from None
        except StoreProviderError:
            raise
        except Exception:
            # Malformed JSON or a structure the library cannot read.
            raise StoreProviderError("APP_STORE_RESPONSE_INVALID") from None

    def _parse(
        self, environment: AppStoreEnvironment, response: StatusResponse
    ) -> VerifiedStoreSubscription:
        candidates: list[VerifiedStoreSubscription] = []
        for group in response.data or []:
            for item in group.lastTransactions or []:
                if not item.signedTransactionInfo:
                    continue
                try:
                    transaction = environment.verifier.verify_and_decode_signed_transaction(
                        item.signedTransactionInfo
                    )
                    plan = self.products.get(str(transaction.productId))
                    if plan is None:
                        continue
                    renewal = (
                        environment.verifier.verify_and_decode_renewal_info(item.signedRenewalInfo)
                        if item.signedRenewalInfo
                        else None
                    )
                except VerificationException as error:
                    raise _verification_error(error) from None
                candidates.append(
                    subscription_from(
                        transaction,
                        renewal,
                        item.rawStatus,
                        plan=plan,
                        sandbox=environment.sandbox,
                    )
                )
        if not candidates:
            raise StorePurchaseInvalidError("APP_STORE_PRODUCT_MISMATCH")
        # One subscription group: normally one candidate. Prefer the latest.
        epoch = datetime.min.replace(tzinfo=UTC)
        return max(candidates, key=lambda candidate: candidate.expires_at or epoch)

    def verify(self, purchase_token: str) -> VerifiedStoreSubscription:
        if not valid_transaction_id(purchase_token):
            raise StorePurchaseInvalidError("APP_STORE_TRANSACTION_INVALID")
        for index, environment in enumerate(self._environments):
            try:
                response = self._statuses(environment, purchase_token)
            except StorePurchaseInvalidError:
                if index + 1 < len(self._environments):
                    continue  # Production first, then the sandbox (App Review).
                raise
            return self._parse(environment, response)
        raise StorePurchaseInvalidError("APP_STORE_PURCHASE_UNKNOWN")

    def acknowledge(self, purchase_token: str, product_id: str) -> None:
        """Apple has no server acknowledgement; the device finishes the transaction."""
        del purchase_token, product_id

    def decode_notification(self, signed_payload: str) -> AppStoreNotification:
        """Verify an App Store Server Notification V2 and extract its subject.

        Raises ``VerificationException`` for anything Apple did not sign for this
        app and environment.
        """
        if not signed_payload or len(signed_payload) > _MAX_SIGNED_PAYLOAD:
            raise VerificationException(VerificationStatus.VERIFICATION_FAILURE)
        last_error: VerificationException | None = None
        for environment in self._environments:
            try:
                payload = environment.verifier.verify_and_decode_notification(signed_payload)
            except VerificationException as error:
                last_error = error
                if error.status is VerificationStatus.INVALID_ENVIRONMENT:
                    continue
                raise
            original: str | None = None
            product: str | None = None
            signed_transaction = payload.data.signedTransactionInfo if payload.data else None
            if signed_transaction:
                transaction = environment.verifier.verify_and_decode_signed_transaction(
                    signed_transaction
                )
                value = transaction.originalTransactionId
                if isinstance(value, str) and valid_transaction_id(value):
                    original = value
                product = str(transaction.productId) if transaction.productId else None
            return AppStoreNotification(
                notification_type=str(payload.rawNotificationType or ""),
                subtype=payload.rawSubtype,
                original_transaction_id=original,
                product_id=product,
            )
        assert last_error is not None
        raise last_error


def build_environments(
    settings: Settings,
    *,
    transport: httpx.BaseTransport | None = None,
    online_checks: bool = True,
) -> list[AppStoreEnvironment]:
    signing_key = load_signing_key(settings.billing_app_store_private_key_file)
    root = load_root_certificate(settings.billing_app_store_root_certificate_file)
    names = (
        [Environment.PRODUCTION, Environment.SANDBOX]
        if settings.billing_app_store_environment == "production"
        and settings.billing_app_store_accept_sandbox
        else [
            Environment.PRODUCTION
            if settings.billing_app_store_environment == "production"
            else Environment.SANDBOX
        ]
    )
    environments: list[AppStoreEnvironment] = []
    for name in names:
        environments.append(
            AppStoreEnvironment(
                verifier=SignedDataVerifier(
                    [root],
                    online_checks,
                    name,
                    settings.billing_app_store_bundle_id,
                    settings.billing_app_store_app_apple_id,
                ),
                client=BoundedAppStoreClient(
                    signing_key=signing_key,
                    key_id=settings.billing_app_store_key_id,
                    issuer_id=settings.billing_app_store_issuer_id,
                    bundle_id=settings.billing_app_store_bundle_id,
                    environment=name,
                    transport=transport,
                ),
                sandbox=name is Environment.SANDBOX,
            )
        )
    return environments


def products_from(settings: Settings) -> dict[str, StorePlan]:
    return {
        settings.billing_app_store_monthly_product_id: StorePlan.MONTHLY,
        settings.billing_app_store_yearly_product_id: StorePlan.YEARLY,
    }


_ADAPTERS: dict[tuple[Any, ...], AppStoreAdapter] = {}
_ADAPTERS_LOCK = threading.Lock()


def _cached_adapter(settings: Settings) -> AppStoreAdapter:
    """One adapter per configuration, so the verifier's key cache survives."""
    key = (
        settings.billing_app_store_bundle_id,
        settings.billing_app_store_app_apple_id,
        settings.billing_app_store_issuer_id,
        settings.billing_app_store_key_id,
        settings.billing_app_store_private_key_file,
        settings.billing_app_store_root_certificate_file,
        settings.billing_app_store_environment,
        settings.billing_app_store_accept_sandbox,
        settings.billing_app_store_monthly_product_id,
        settings.billing_app_store_yearly_product_id,
    )
    with _ADAPTERS_LOCK:
        adapter = _ADAPTERS.get(key)
        if adapter is None:
            adapter = _ADAPTERS[key] = AppStoreAdapter(
                products=products_from(settings), environments=build_environments(settings)
            )
        return adapter
