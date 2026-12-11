from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AuditLog, Event, User
from app.routes.auth import get_current_user, require_admin
from app.schemas import AuditLogResponse, HourlyStatPoint, StatsResponse

router = APIRouter(prefix="/api", tags=["stats_and_audit"])


@router.get("/stats", response_model=StatsResponse)
def get_stats(
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StatsResponse:
    now_utc = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0, tzinfo=None)
    start_utc = now_utc - timedelta(hours=23)

    buckets: dict[str, dict[str, int]] = {}
    for offset in range(24):
        bucket_dt = start_utc + timedelta(hours=offset)
        key = bucket_dt.strftime("%Y-%m-%dT%H:00:00Z")
        buckets[key] = {"no_helmet": 0, "zone_intrusion": 0, "no_vest": 0}

    rows = db.execute(
        select(Event.event_time, Event.event_type).where(Event.event_time >= start_utc)
    ).all()

    for ev_time, ev_type in rows:
        bucket_dt = ev_time.replace(minute=0, second=0, microsecond=0)
        key = bucket_dt.strftime("%Y-%m-%dT%H:00:00Z")
        if key in buckets and ev_type in buckets[key]:
            buckets[key][ev_type] += 1

    points = [
        HourlyStatPoint(
            hour=hour_key,
            no_helmet=counts["no_helmet"],
            zone_intrusion=counts["zone_intrusion"],
            no_vest=counts["no_vest"],
        )
        for hour_key, counts in buckets.items()
    ]
    return StatsResponse(hours=points)


@router.get("/audit", response_model=list[AuditLogResponse])
def get_audit_log(
    limit: int = Query(default=50, ge=1, le=200),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[AuditLogResponse]:
    logs = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)).all()
    return [AuditLogResponse.model_validate(item) for item in logs]
