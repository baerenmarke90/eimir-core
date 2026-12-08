"""A test PKI that signs App Store data the way Apple does.

Apple signs transactions, renewal info and notifications as ES256 JWS whose
``x5c`` header carries leaf, intermediate and root certificates. The leaf and
intermediate carry Apple's marker OIDs, which the official verifier checks.
This module builds such a chain with a throwaway root so the real
``SignedDataVerifier`` verifies test data end to end; only the trust anchor
differs from production.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

_LEAF_OID = x509.ObjectIdentifier("1.2.840.113635.100.6.11.1")
_INTERMEDIATE_OID = x509.ObjectIdentifier("1.2.840.113635.100.6.2.1")
BUNDLE_ID = "de.eimir.app"
APP_APPLE_ID = 6700000001
MONTHLY = "eimir_pro_monthly"
YEARLY = "eimir_pro_yearly"


def _name(common_name: str) -> x509.Name:
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])


def _certificate(
    subject: str,
    key: ec.EllipticCurvePrivateKey,
    issuer: str,
    issuer_key: ec.EllipticCurvePrivateKey,
    *,
    ca: bool,
    marker: x509.ObjectIdentifier | None,
) -> x509.Certificate:
    now = datetime.now(UTC)
    builder = (
        x509.CertificateBuilder()
        .subject_name(_name(subject))
        .issuer_name(_name(issuer))
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=30))
        .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=not ca,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=ca,
                crl_sign=ca,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        .add_extension(
            x509.AuthorityKeyIdentifier.from_issuer_public_key(issuer_key.public_key()),
            critical=False,
        )
    )
    if marker is not None:
        builder = builder.add_extension(
            x509.UnrecognizedExtension(marker, b"\x05\x00"), critical=False
        )
    return builder.sign(issuer_key, hashes.SHA256())


def _der(certificate: x509.Certificate) -> bytes:
    return certificate.public_bytes(serialization.Encoding.DER)


@dataclass
class FakeApple:
    """Root, intermediate and leaf; signs payloads with the leaf key."""

    root: x509.Certificate
    root_key: ec.EllipticCurvePrivateKey
    intermediate: x509.Certificate
    leaf: x509.Certificate
    leaf_key: ec.EllipticCurvePrivateKey

    @classmethod
    def create(cls) -> FakeApple:
        root_key = ec.generate_private_key(ec.SECP256R1())
        intermediate_key = ec.generate_private_key(ec.SECP256R1())
        leaf_key = ec.generate_private_key(ec.SECP256R1())
        root = _certificate("Test Root", root_key, "Test Root", root_key, ca=True, marker=None)
        intermediate = _certificate(
            "Test Intermediate",
            intermediate_key,
            "Test Root",
            root_key,
            ca=True,
            marker=_INTERMEDIATE_OID,
        )
        leaf = _certificate(
            "Test Leaf",
            leaf_key,
            "Test Intermediate",
            intermediate_key,
            ca=False,
            marker=_LEAF_OID,
        )
        return cls(root, root_key, intermediate, leaf, leaf_key)

    @property
    def root_der(self) -> bytes:
        return _der(self.root)

    def write_root(self, directory: Path) -> Path:
        path = directory / "AppleRootCA-G3.cer"
        path.write_bytes(self.root_der)
        return path

    def sign(
        self, payload: dict[str, Any], *, key: ec.EllipticCurvePrivateKey | None = None
    ) -> str:
        chain = [
            base64.b64encode(_der(certificate)).decode()
            for certificate in (self.leaf, self.intermediate, self.root)
        ]
        return jwt.encode(payload, key or self.leaf_key, algorithm="ES256", headers={"x5c": chain})


def write_signing_key(directory: Path) -> Path:
    """A throwaway In-App Purchase key in Apple's .p8 (PKCS#8 PEM) format."""
    key = ec.generate_private_key(ec.SECP256R1())
    path = directory / "SubscriptionKey.p8"
    path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    return path


def millis(value: datetime) -> int:
    return int(value.timestamp() * 1000)


def transaction(
    *,
    original: str = "2000000000000001",
    product: str = YEARLY,
    token: str | None = None,
    expires: datetime,
    environment: str = "Production",
    bundle_id: str = BUNDLE_ID,
    **extra: Any,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    body: dict[str, Any] = {
        "transactionId": original,
        "originalTransactionId": original,
        "bundleId": bundle_id,
        "productId": product,
        "subscriptionGroupIdentifier": "21000001",
        "purchaseDate": millis(now - timedelta(days=1)),
        "originalPurchaseDate": millis(now - timedelta(days=1)),
        "expiresDate": millis(expires),
        "quantity": 1,
        "type": "Auto-Renewable Subscription",
        "inAppOwnershipType": "PURCHASED",
        "signedDate": millis(now),
        "environment": environment,
        "transactionReason": "PURCHASE",
        "storefront": "DEU",
        "currency": "EUR",
        "price": 59990,
    }
    if token is not None:
        body["appAccountToken"] = token
    body.update(extra)
    return body


def renewal(
    *,
    original: str = "2000000000000001",
    product: str = YEARLY,
    environment: str = "Production",
    auto_renew: int = 1,
    **extra: Any,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "originalTransactionId": original,
        "autoRenewProductId": product,
        "productId": product,
        "autoRenewStatus": auto_renew,
        "signedDate": millis(datetime.now(UTC)),
        "environment": environment,
        "recentSubscriptionStartDate": millis(datetime.now(UTC) - timedelta(days=1)),
    }
    body.update(extra)
    return body


def status_response(
    apple: FakeApple,
    items: list[tuple[int, dict[str, Any], dict[str, Any] | None]],
    *,
    environment: str = "Production",
) -> dict[str, Any]:
    return {
        "environment": environment,
        "bundleId": BUNDLE_ID,
        "appAppleId": APP_APPLE_ID,
        "data": [
            {
                "subscriptionGroupIdentifier": "21000001",
                "lastTransactions": [
                    {
                        "status": status,
                        "originalTransactionId": signed["originalTransactionId"],
                        "signedTransactionInfo": apple.sign(signed),
                        **(
                            {"signedRenewalInfo": apple.sign(renewal_info)}
                            if renewal_info is not None
                            else {}
                        ),
                    }
                    for status, signed, renewal_info in items
                ],
            }
        ],
    }


def notification(
    apple: FakeApple,
    notification_type: str,
    *,
    subtype: str | None = None,
    signed_transaction: dict[str, Any] | None = None,
    environment: str = "Production",
    bundle_id: str = BUNDLE_ID,
    app_apple_id: int | None = APP_APPLE_ID,
) -> str:
    data: dict[str, Any] = {
        "bundleId": bundle_id,
        "environment": environment,
        "status": 1,
    }
    if app_apple_id is not None:
        data["appAppleId"] = app_apple_id
    if signed_transaction is not None:
        data["signedTransactionInfo"] = apple.sign(signed_transaction)
    payload: dict[str, Any] = {
        "notificationType": notification_type,
        "notificationUUID": "002e14d5-51f5-4503-b5a8-c3a1af68eb20",
        "version": "2.0",
        "signedDate": millis(datetime.now(UTC)),
        "data": data,
    }
    if subtype is not None:
        payload["subtype"] = subtype
    return apple.sign(payload)
