"""Current delivery and backup health shared by the overview and the alerts."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from eimir.engagement.models import (
    EmailDelivery,
    EmailDeliveryStatus,
    PushDelivery,
    PushDeliveryStatus,
)
from eimir.monitoring.models import BackupSignal

DELIVERY_FAILURE_BURST = 5
"""More failed deliveries than this within an hour count as a problem."""


def failed_deliveries_since(session: Session, since: datetime) -> tuple[int, int]:
    """Return (failed emails, failed pushes) finished since ``since``."""
    emails = session.execute(
        select(func.count())
        .select_from(EmailDelivery)
        .where(
            EmailDelivery.status == EmailDeliveryStatus.FAILED.value,
            EmailDelivery.finished_at >= since,
        )
    ).scalar_one()
    pushes = session.execute(
        select(func.count())
        .select_from(PushDelivery)
        .where(
            PushDelivery.status == PushDeliveryStatus.FAILED.value,
            PushDelivery.finished_at >= since,
        )
    ).scalar_one()
    return int(emails), int(pushes)


def delivery_status(failures: int) -> str:
    return "problem" if failures > DELIVERY_FAILURE_BURST else "ok"


BackupStatus = Literal["not_configured", "ok", "stale"]

BACKUP_STALE_AFTER = timedelta(hours=36)
"""A daily backup that is this late counts as missing: one night plus slack."""


RECORD_BACKUP_SQL = (
    "INSERT INTO backup_signals (source, last_success_at) VALUES (:source, now()) "
    "ON CONFLICT (source) DO UPDATE SET last_success_at = EXCLUDED.last_success_at"
)
"""What a backup job runs after a success; the database clock sets the time."""


def last_backup_at(session: Session) -> datetime | None:
    """The newest success any backup job reported, or ``None`` without a report."""
    return session.execute(select(func.max(BackupSignal.last_success_at))).scalar_one()


def backup_status(last_success_at: datetime | None, at: datetime) -> BackupStatus:
    """``not_configured`` without a report, else ``ok`` or ``stale`` by its age."""
    if last_success_at is None:
        return "not_configured"
    return "stale" if at - last_success_at > BACKUP_STALE_AFTER else "ok"
