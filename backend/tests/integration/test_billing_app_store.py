"""App Store purchases reconcile into the shared Space entitlement (Slice 2).

The real ``AppStoreAdapter`` runs end to end: Apple's ``SignedDataVerifier``
checks every signed transaction and notification against a throwaway test
root, and the App Store Server API is an ``httpx.MockTransport`` that answers
with signed status responses. Only the trust anchor and the network differ
from production.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from eimir.billing import service as billing_service
from eimir.billing.app_store import AppStoreAdapter, build_environments, products_from
from eimir.billing.models import StoreChannel
from eimir.billing.store import VerifiedStoreSubscription, token_reference
from eimir.config import get_settings
from eimir.core.clock import now
from eimir.entitlements import service as entitlement_service
from eimir.entitlements.models import EntitlementGrant, EntitlementStatus
from eimir.relationship.models import Membership, MembershipStatus
from eimir.relationship.service import add_member
from tests.conftest import auth, make_account, make_space, requires_database, sign_in
from tests.support.app_store import (
    APP_APPLE_ID,
    BUNDLE_ID,
    MONTHLY,
    YEARLY,
    FakeApple,
    millis,
    notification,
    renewal,
    status_response,
    transaction,
    write_signing_key,
)

pytestmark = [pytest.mark.integration, requires_database]
ORIGINAL = "2000000000000001"
# StoreKit returns the latest transaction of a renewal chain; any ID works.
RENEWAL_TRANSACTION = "2000000000000777"
NOTIFY = "/api/v1/billing/app-store/notifications"


@dataclass
class AppleState:
    """Apple's current answer per original transaction, plus the calls made."""

    apple: FakeApple
    answers: dict[str, dict[str, Any]] = field(default_factory=dict)
    requests: list[str] = field(default_factory=list)
    unavailable: bool = False

    def put(
        self,
        reference: UUID | None,
        status: int = 1,
        *,
        days: float = 30,
        product: str = YEARLY,
        aliases: tuple[str, ...] = (RENEWAL_TRANSACTION,),
        **extra: Any,
    ) -> None:
        body = status_response(
            self.apple,
            [
                (
                    status,
                    transaction(
                        product=product,
                        token=str(reference).upper() if reference else None,
                        expires=datetime.now(UTC) + timedelta(days=days),
                        **extra,
                    ),
                    renewal(product=product),
                )
            ],
        )
        for key in (ORIGINAL, *aliases):
            self.answers[key] = body

    def handle(self, request: httpx.Request) -> httpx.Response:
        transaction_id = request.url.path.rsplit("/", 1)[-1]
        self.requests.append(transaction_id)
        if self.unavailable:
            return httpx.Response(503)
        body = self.answers.get(transaction_id)
        # Each Apple environment knows only its own transactions.
        sandbox_host = request.url.host == "api.storekit-sandbox.apple.com"
        if body is not None and (body["environment"] == "Sandbox") != sandbox_host:
            body = None
        if body is None:
            return httpx.Response(
                404,
                content=json.dumps({"errorCode": 4040010, "errorMessage": "x"}).encode(),
                headers={"content-type": "application/json"},
            )
        return httpx.Response(
            200, content=json.dumps(body).encode(), headers={"content-type": "application/json"}
        )


@pytest.fixture
def apple(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Any:
    fake = FakeApple.create()
    monkeypatch.setenv("EIMIR_DEPLOYMENT", "cloud")
    monkeypatch.setenv("EIMIR_BILLING_APP_STORE_BUNDLE_ID", BUNDLE_ID)
    monkeypatch.setenv("EIMIR_BILLING_APP_STORE_APP_APPLE_ID", str(APP_APPLE_ID))
    monkeypatch.setenv("EIMIR_BILLING_APP_STORE_ISSUER_ID", "57246542-96fe-1a63-e053-0824d011072a")
    monkeypatch.setenv("EIMIR_BILLING_APP_STORE_KEY_ID", "2X9R4HXF34")
    monkeypatch.setenv("EIMIR_BILLING_APP_STORE_PRIVATE_KEY_FILE", str(write_signing_key(tmp_path)))
    monkeypatch.setenv(
        "EIMIR_BILLING_APP_STORE_ROOT_CERTIFICATE_FILE", str(fake.write_root(tmp_path))
    )
    # The production setting falls back to the sandbox (default).
    monkeypatch.delenv("EIMIR_BILLING_APP_STORE_ENVIRONMENT", raising=False)
    get_settings.cache_clear()
    state = AppleState(fake)
    settings = get_settings()
    adapter = AppStoreAdapter(
        products=products_from(settings),
        environments=build_environments(
            settings, transport=httpx.MockTransport(state.handle), online_checks=False
        ),
    )
    monkeypatch.setattr(billing_service, "app_store_adapter", lambda settings: adapter)
    yield state
    get_settings.cache_clear()


@pytest.fixture
def couple(session: Session) -> dict[str, Any]:
    anna, ben = make_account(session, "Anna"), make_account(session, "Ben")
    space = make_space(session, anna)
    add_member(session, space.id, ben)
    session.flush()
    return {
        "anna": anna,
        "ben": ben,
        "space": space,
        "a": auth(sign_in(session, anna)),
        "b": auth(sign_in(session, ben)),
    }


def base(couple: dict[str, Any]) -> str:
    return f"/api/v1/spaces/{couple['space'].id}"


def start(client: TestClient, couple: dict[str, Any], who: str = "a", plan: str = "yearly") -> Any:
    return client.post(
        base(couple) + "/billing/purchases",
        json={"store": "APP_STORE", "plan": plan},
        headers=couple[who],
    )


def submit(
    client: TestClient,
    couple: dict[str, Any],
    token: str = RENEWAL_TRANSACTION,
    who: str = "a",
    **body: Any,
) -> Any:
    return client.post(
        base(couple) + "/billing/app-store/purchases",
        json={"purchaseToken": token, **body},
        headers=couple[who],
    )


def tier(client: TestClient, couple: dict[str, Any], who: str = "a") -> str:
    response = client.get(base(couple) + "/entitlements", headers=couple[who])
    assert response.status_code == 200
    return str(response.json()["tier"])


def notify(client: TestClient, signed_payload: str) -> Any:
    return client.post(NOTIFY, json={"signedPayload": signed_payload})


def signed(state: AppleState, kind: str, subtype: str | None = None, **extra: Any) -> str:
    return notification(
        state.apple,
        kind,
        subtype=subtype,
        signed_transaction=transaction(expires=now() + timedelta(days=30), **extra),
    )


def bought(client: TestClient, couple: dict[str, Any], state: AppleState) -> UUID:
    response = start(client, couple)
    assert response.status_code == 201, response.text
    reference = UUID(response.json()["purchaseReference"])
    state.put(reference)
    return reference


def app_store_grants(session: Session) -> list[EntitlementGrant]:
    return list(
        session.execute(
            select(EntitlementGrant).where(EntitlementGrant.source_type == "APP_STORE")
        ).scalars()
    )


def test_cloud_lists_the_app_store_with_both_products(client, couple, apple) -> None:  # type: ignore[no-untyped-def]
    body = client.get(base(couple) + "/billing/channels", headers=couple["a"]).json()
    assert body["channels"] == [
        {
            "store": "APP_STORE",
            "productId": "eimir_pro",
            "plans": [
                {"plan": "monthly", "storePlanId": MONTHLY},
                {"plan": "yearly", "storePlanId": YEARLY},
            ],
            "manageUrl": "https://apps.apple.com/account/subscriptions",
        }
    ]
    started = start(client, couple, plan="monthly")
    assert started.status_code == 201
    assert started.json()["storePlanId"] == MONTHLY


def test_one_purchase_unlocks_pro_for_both_partners(client, session, couple, apple) -> None:  # type: ignore[no-untyped-def]
    reference = bought(client, couple, apple)
    response = submit(client, couple)
    assert response.status_code == 200, response.text
    assert response.json()["outcome"] == "confirmed"
    assert response.json()["entitlement"]["tier"] == "PREMIUM"
    assert tier(client, couple, "a") == tier(client, couple, "b") == "PREMIUM"

    grant = app_store_grants(session)[0]
    assert grant.space_id == couple["space"].id
    assert grant.account_id == couple["anna"].id
    # The grant follows the subscription (original transaction), hashed.
    assert grant.external_reference == token_reference(StoreChannel.APP_STORE, ORIGINAL)
    assert ORIGINAL not in json.dumps(grant.metadata_)
    assert grant.metadata_["plan"] == "yearly"
    assert reference != couple["anna"].id

    # Submitting the original transaction is the same subscription: one grant.
    assert submit(client, couple, token=ORIGINAL).json()["outcome"] == "confirmed"
    assert len(app_store_grants(session)) == 1

    partner = start(client, couple, "b")
    assert partner.status_code == 409
    assert partner.json()["code"] == "BILLING_SPACE_ALREADY_PREMIUM"


def test_free_trial_maps_to_trial(client, session, couple, apple) -> None:  # type: ignore[no-untyped-def]
    reference = UUID(start(client, couple).json()["purchaseReference"])
    apple.put(reference, days=14, offerType=1, offerDiscountType="FREE_TRIAL")
    assert submit(client, couple).json()["outcome"] == "confirmed"
    body = client.get(base(couple) + "/entitlements", headers=couple["b"]).json()
    assert body["tier"] == "PREMIUM"
    assert body["status"] == "TRIAL"


def test_only_the_sponsor_can_submit_and_other_spaces_stay_free(  # type: ignore[no-untyped-def]
    client, session, couple, apple
) -> None:
    bought(client, couple, apple)
    partner = submit(client, couple, who="b")
    assert partner.status_code == 404
    assert partner.json()["code"] == "BILLING_PURCHASE_NOT_FOUND"

    stranger = make_account(session, "Stranger")
    other = make_space(session, stranger)
    replay = client.post(
        f"/api/v1/spaces/{other.id}/billing/app-store/purchases",
        json={"purchaseToken": RENEWAL_TRANSACTION},
        headers=auth(sign_in(session, stranger)),
    )
    assert replay.status_code == 404
    assert entitlement_service.get_effective_space_entitlement(session, other.id).tier == "FREE"


def test_purchase_without_eimir_reference_or_unknown_is_rejected(client, couple, apple) -> None:  # type: ignore[no-untyped-def]
    apple.put(None)
    assert submit(client, couple).status_code == 404
    unknown = submit(client, couple, token="1999999999999999")
    assert unknown.status_code == 422
    assert unknown.json()["code"] == "BILLING_PURCHASE_INVALID"
    malformed = submit(client, couple, token="not-a-transaction")
    assert malformed.status_code == 422
    # A Google Play token never reaches the App Store submission route.
    assert apple.requests == [RENEWAL_TRANSACTION, "1999999999999999", "1999999999999999"]


def test_store_outage_is_retryable_and_changes_nothing(client, couple, apple) -> None:  # type: ignore[no-untyped-def]
    bought(client, couple, apple)
    apple.unavailable = True
    response = submit(client, couple)
    assert response.status_code == 503
    assert response.json()["code"] == "BILLING_STORE_UNAVAILABLE"
    assert tier(client, couple) == "FREE"
    deferred = notify(client, signed(apple, "DID_RENEW"))
    assert deferred.status_code == 503


def test_notifications_follow_apples_subscription_status(client, session, couple, apple) -> None:  # type: ignore[no-untyped-def]
    reference = UUID(start(client, couple).json()["purchaseReference"])
    apple.put(reference)
    # Pro arrives through the notification even if the app never submits.
    assert notify(client, signed(apple, "SUBSCRIBED", "INITIAL_BUY")).status_code == 200
    assert tier(client, couple, "b") == "PREMIUM"

    # Renewal: Apple reports a later expiry.
    apple.put(reference, days=400)
    assert notify(client, signed(apple, "DID_RENEW")).status_code == 200
    effective = entitlement_service.get_effective_space_entitlement(session, couple["space"].id)
    assert effective.effective_until is not None
    assert effective.effective_until > now() + timedelta(days=300)

    # Billing grace period keeps access until Apple's grace end.
    apple.answers[ORIGINAL] = status_response(
        apple.apple,
        [
            (
                4,
                transaction(token=str(reference), expires=datetime.now(UTC) - timedelta(hours=1)),
                renewal(gracePeriodExpiresDate=millis(datetime.now(UTC) + timedelta(days=6))),
            )
        ],
    )
    assert notify(client, signed(apple, "DID_FAIL_TO_RENEW", "GRACE_PERIOD")).status_code == 200
    body = client.get(base(couple) + "/entitlements", headers=couple["b"]).json()
    assert body["tier"] == "PREMIUM" and body["isInGracePeriod"] is True

    # Billing retry after grace: no access, history stays.
    apple.put(reference, 3, days=-1)
    assert notify(client, signed(apple, "GRACE_PERIOD_EXPIRED")).status_code == 200
    assert tier(client, couple) == "FREE"

    # Recovered payment: Pro returns for both partners.
    apple.put(reference, days=30)
    assert notify(client, signed(apple, "DID_RENEW", "BILLING_RECOVERY")).status_code == 200
    assert tier(client, couple, "b") == "PREMIUM"

    # Cancelled renewal keeps the paid period.
    assert (
        notify(
            client, signed(apple, "DID_CHANGE_RENEWAL_STATUS", "AUTO_RENEW_DISABLED")
        ).status_code
        == 200
    )
    assert tier(client, couple) == "PREMIUM"

    # Expiry downgrades to Free; the grant row stays.
    apple.put(reference, 2, days=-1)
    assert notify(client, signed(apple, "EXPIRED", "VOLUNTARY")).status_code == 200
    assert tier(client, couple) == "FREE"
    grants = app_store_grants(session)
    assert len(grants) == 1 and grants[0].status == "EXPIRED"
    assert submit(client, couple, restore=True).json()["outcome"] == "expired"


def test_refund_ends_pro_and_a_later_resubscription_restores_it(  # type: ignore[no-untyped-def]
    client, session, couple, apple
) -> None:
    reference = bought(client, couple, apple)
    submit(client, couple)
    revoked = datetime.now(UTC) - timedelta(minutes=5)
    apple.put(reference, 5, revocationDate=millis(revoked), revocationReason=0)
    assert notify(client, signed(apple, "REFUND")).status_code == 200
    assert tier(client, couple) == tier(client, couple, "b") == "FREE"
    grant = app_store_grants(session)[0]
    assert grant.status == EntitlementStatus.EXPIRED.value

    # Apple keeps the original transaction when the customer subscribes again.
    apple.put(reference, 1, days=30)
    assert notify(client, signed(apple, "SUBSCRIBED", "RESUBSCRIBE")).status_code == 200
    assert tier(client, couple) == "PREMIUM"


def test_notifications_must_be_signed_by_apple_for_this_app(client, couple, apple) -> None:  # type: ignore[no-untyped-def]
    reference = bought(client, couple, apple)
    apple.put(reference)
    impostor = FakeApple.create()
    forged = notification(
        impostor,
        "SUBSCRIBED",
        signed_transaction=transaction(expires=now() + timedelta(days=30)),
    )
    assert notify(client, forged).status_code == 401
    foreign = notification(apple.apple, "SUBSCRIBED", bundle_id="com.example.other")
    assert notify(client, foreign).status_code == 401
    assert client.post(NOTIFY, content=b"not json").status_code == 401
    assert client.post(NOTIFY, json={"signedPayload": 1}).status_code == 401
    assert tier(client, couple) == "FREE"
    assert apple.requests == []

    # Apple's test notification and other products are acknowledged quietly.
    assert notify(client, notification(apple.apple, "TEST")).status_code == 200
    other = signed(apple, "DID_RENEW", product="some_consumable")
    assert notify(client, other).status_code == 200
    assert tier(client, couple) == "FREE"


def test_sandbox_notifications_reach_a_production_server(client, couple, apple) -> None:  # type: ignore[no-untyped-def]
    # App Review and TestFlight buy in the sandbox against the production server.
    reference = UUID(start(client, couple).json()["purchaseReference"])
    apple.answers[ORIGINAL] = status_response(
        apple.apple,
        [
            (
                1,
                transaction(
                    token=str(reference),
                    expires=datetime.now(UTC) + timedelta(days=3),
                    environment="Sandbox",
                ),
                renewal(environment="Sandbox"),
            )
        ],
        environment="Sandbox",
    )
    sandbox = notification(
        apple.apple,
        "SUBSCRIBED",
        environment="Sandbox",
        signed_transaction=transaction(expires=now() + timedelta(days=3), environment="Sandbox"),
    )
    assert notify(client, sandbox).status_code == 200
    assert tier(client, couple) == "PREMIUM"


def test_notifications_are_rejected_without_cloud_configuration(client) -> None:  # type: ignore[no-untyped-def]
    assert client.post(NOTIFY, json={"signedPayload": "x"}).status_code == 401


def test_pro_bought_on_one_store_is_active_for_the_other(client, session, couple, apple) -> None:  # type: ignore[no-untyped-def]
    entitlement_service.record_grant(
        session,
        space_id=couple["space"].id,
        account_id=couple["ben"].id,
        source_type="GOOGLE_PLAY",
        status=EntitlementStatus.ACTIVE,
        external_reference="gp:android-purchase",
        source_event_at=now(),
        effective_from=now(),
        effective_until=now() + timedelta(days=30),
    )
    session.flush()
    # The Android purchase already covers the Space in the iOS app.
    assert tier(client, couple, "a") == "PREMIUM"
    response = start(client, couple)
    assert response.status_code == 409
    assert response.json()["code"] == "BILLING_SPACE_ALREADY_PREMIUM"


def test_restore_rebinds_only_after_the_sponsor_left_the_space(  # type: ignore[no-untyped-def]
    client, session, couple, apple
) -> None:
    bought(client, couple, apple)
    submit(client, couple)
    anna = couple["anna"]
    second_space = make_space(session, make_account(session, "Cara"))
    add_member(session, second_space.id, anna)
    session.flush()
    url = f"/api/v1/spaces/{second_space.id}/billing/app-store/purchases"
    stays = client.post(
        url, json={"purchaseToken": RENEWAL_TRANSACTION, "restore": True}, headers=couple["a"]
    )
    assert stays.status_code == 404

    membership = session.execute(
        select(Membership).where(
            Membership.account_id == anna.id, Membership.space_id == couple["space"].id
        )
    ).scalar_one()
    membership.status = MembershipStatus.LEFT.value
    session.flush()
    moved = client.post(
        url, json={"purchaseToken": RENEWAL_TRANSACTION, "restore": True}, headers=couple["a"]
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["outcome"] == "restored"
    assert (
        entitlement_service.get_effective_space_entitlement(session, couple["space"].id).tier
        == "FREE"
    )


def test_a_google_play_verification_cannot_answer_an_app_store_submission(  # type: ignore[no-untyped-def]
    client, couple, apple, monkeypatch: pytest.MonkeyPatch
) -> None:
    reference = UUID(start(client, couple).json()["purchaseReference"])

    class WrongStore:
        store = StoreChannel.APP_STORE

        def verify(self, token: str) -> VerifiedStoreSubscription:
            return VerifiedStoreSubscription(
                store=StoreChannel.GOOGLE_PLAY,
                reference="gp:x",
                purchase_reference=reference,
                product_id="eimir_pro",
                plan_id="yearly",
                status=EntitlementStatus.ACTIVE,
                started_at=now(),
                expires_at=now() + timedelta(days=1),
                auto_renewing=True,
                acknowledged=True,
                test_purchase=False,
            )

        def acknowledge(self, token: str, product_id: str) -> None:
            raise AssertionError

    monkeypatch.setattr(billing_service, "app_store_adapter", lambda settings: WrongStore())
    response = submit(client, couple)
    assert response.status_code == 422
    assert tier(client, couple) == "FREE"
