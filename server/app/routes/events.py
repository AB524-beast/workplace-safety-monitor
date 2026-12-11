from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import threading
import time
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
import numpy as np
from pydantic import ValidationError
from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import AuditLog, Device, Embedding, Event, User
from app.routes.auth import get_current_user, require_admin
from app.routes.devices import get_active_device
from app.routes.ws import ws_manager
from app.schemas import (
    EventIngestMetadata,
    EventIngestResponse,
    EventListResponse,
    EventResponse,
    EventType,
    SearchHit,
    SearchResponse,
)
from app.vector_index import vector_index
from app.vision_embed import blob_to_vector, embedder, vector_to_blob

router = APIRouter(prefix="/api/events", tags=["events"])

_DEVICE_RATE_LOCK = threading.Lock()
_DEVICE_REQUEST_TIMESTAMPS: dict[int, deque[float]] = defaultdict(deque)
_DEVICE_MAX_PER_MINUTE = 60


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _enforce_device_rate_limit(device_id: int) -> None:
    now = time.monotonic()
    with _DEVICE_RATE_LOCK:
        q = _DEVICE_REQUEST_TIMESTAMPS[device_id]
        while q and (now - q[0]) > 60.0:
            q.popleft()
        if len(q) >= _DEVICE_MAX_PER_MINUTE:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Device ingest rate limit exceeded",
            )
        q.append(now)


def _normalize_utc_naive(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc).replace(tzinfo=None)
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _snapshot_root() -> Path:
    root = Path(settings.snapshot_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def _resolve_snapshot_file(snapshot_path: str) -> Path:
    root = _snapshot_root()
    candidate = Path(snapshot_path)
    if not candidate.is_absolute():
        candidate = (root / candidate.name).resolve()
    else:
        candidate = candidate.resolve()
    if root not in candidate.parents or not candidate.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Snapshot not found")
    return candidate


def _to_event_response(ev: Event, camera_id: str | None = None) -> EventResponse:
    return EventResponse(
        id=ev.id,
        device_id=ev.device_id,
        camera_id=camera_id,
        event_type=ev.event_type,  # type: ignore[arg-type]
        confidence=ev.confidence,
        bbox_json=ev.bbox_json,
        event_time=ev.event_time,
        created_at=ev.created_at,
        image_url=f"/api/events/{ev.id}/image",
    )


@router.post("", response_model=EventIngestResponse, status_code=status.HTTP_201_CREATED)
async def ingest_event(
    request: Request,
    metadata: str = Form(...),
    image: UploadFile = File(...),
    device: Device = Depends(get_active_device),
    db: Session = Depends(get_db),
) -> EventIngestResponse:
    _enforce_device_rate_limit(device.id)

    content_length_hdr = request.headers.get("content-length")
    if content_length_hdr:
        try:
            if int(content_length_hdr) > settings.max_upload_bytes:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Upload body exceeds maximum allowed size",
                )
        except ValueError:
            pass

    image_bytes = await image.read()
    total_estimated_bytes = len(image_bytes) + len(metadata.encode("utf-8"))
    if total_estimated_bytes > settings.max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Upload exceeds maximum allowed size",
        )
    if len(image_bytes) == 0 or len(image_bytes) > settings.max_crop_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Image must be non-empty and at most 100 KB",
        )
    if not image_bytes.startswith(b"\xff\xd8\xff"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid JPEG magic bytes",
        )

    try:
        meta_dict: dict[str, Any] = json.loads(metadata)
        parsed_meta = EventIngestMetadata.model_validate(meta_dict)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid metadata payload: {exc}",
        )

    event_time_naive = _normalize_utc_naive(parsed_meta.event_time)
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    skew_seconds = abs((now_naive - event_time_naive).total_seconds())
    if skew_seconds > settings.timestamp_skew_seconds:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Event timestamp outside allowed clock skew window",
        )

    vec = embedder.embed_image_bytes(image_bytes)

    window_cutoff = now_naive - timedelta(seconds=settings.duplicate_window_seconds)
    recent_rows = db.execute(
        select(Event.id, Embedding.vector)
        .join(Embedding, Embedding.event_id == Event.id)
        .where(
            and_(
                Event.device_id == device.id,
                Event.event_type == parsed_meta.event_type,
                Event.created_at >= window_cutoff,
            )
        )
    ).all()

    max_sim: float | None = None
    for _, raw_blob in recent_rows:
        if raw_blob is None:
            continue
        candidate_vec = blob_to_vector(bytes(raw_blob))
        sim = float(np.dot(vec, candidate_vec))
        if max_sim is None or sim > max_sim:
            max_sim = sim
        if sim > settings.duplicate_sim_threshold:
            return EventIngestResponse(
                status="duplicate_suppressed",
                event=None,
                similarity=sim,
            )

    root = _snapshot_root()
    filename = f"{uuid4()}.jpg"
    dest_file = (root / filename).resolve()
    if root not in dest_file.parents:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid snapshot path")
    dest_file.write_bytes(image_bytes)

    blob = vector_to_blob(vec)
    event = Event(
        device_id=device.id,
        event_type=parsed_meta.event_type,
        confidence=parsed_meta.confidence,
        bbox_json=parsed_meta.bbox,
        snapshot_path=str(dest_file),
        event_time=event_time_naive,
    )
    db.add(event)
    db.flush()

    embedding = Embedding(
        event_id=event.id,
        vector=blob,
        model=f"{settings.clip_model}:{settings.clip_pretrained}",
    )
    db.add(embedding)
    db.commit()
    db.refresh(event)

    vector_index.upsert(event.id, vec)
    event_resp = _to_event_response(event, camera_id=device.camera_id)

    await ws_manager.broadcast_json(
        {
            "type": "new_event",
            "event": event_resp.model_dump(mode="json"),
        }
    )

    return EventIngestResponse(
        status="created",
        event=event_resp,
        similarity=max_sim,
    )


@router.get("", response_model=EventListResponse)
def list_events(
    event_type: EventType | None = None,
    device_id: int | None = None,
    start_time: datetime | None = None,
    end_time: datetime | None = None,
    limit: int = 20,
    offset: int = 0,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EventListResponse:
    if limit < 1 or limit > 100:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="limit must be between 1 and 100")
    if offset < 0:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="offset must be >= 0")

    conditions = []
    if event_type is not None:
        conditions.append(Event.event_type == event_type)
    if device_id is not None:
        conditions.append(Event.device_id == device_id)
    if start_time is not None:
        conditions.append(Event.event_time >= _normalize_utc_naive(start_time))
    if end_time is not None:
        conditions.append(Event.event_time <= _normalize_utc_naive(end_time))

    where_clause = and_(*conditions) if conditions else True

    total = db.scalar(select(func.count(Event.id)).where(where_clause)) or 0
    rows = db.execute(
        select(Event, Device.camera_id)
        .join(Device, Device.id == Event.device_id)
        .where(where_clause)
        .order_by(Event.event_time.desc(), Event.id.desc())
        .limit(limit)
        .offset(offset)
    ).all()

    items = [_to_event_response(ev, camera_id=cam_id) for ev, cam_id in rows]
    return EventListResponse(items=items, total=int(total), limit=limit, offset=offset)


@router.get("/{event_id}/image")
def get_event_image(
    event_id: int,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    event = db.scalar(select(Event).where(Event.id == event_id))
    if not event:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found")

    file_path = _resolve_snapshot_file(event.snapshot_path)
    return FileResponse(path=str(file_path), media_type="image/jpeg")


@router.get("/{event_id}/similar", response_model=SearchResponse)
def get_similar_events(
    event_id: int,
    k: int = 10,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SearchResponse:
    if k < 1 or k > 50:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="k must be between 1 and 50")

    emb = db.scalar(select(Embedding).where(Embedding.event_id == event_id))
    if not emb:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event embedding not found")

    query_vec = blob_to_vector(bytes(emb.vector))
    matches = vector_index.search(query_vec, k=k, exclude_event_id=event_id)
    if not matches:
        return SearchResponse(query=f"similar_to:{event_id}", results=[])

    matched_ids = [eid for eid, _ in matches]
    rows = db.execute(
        select(Event, Device.camera_id)
        .join(Device, Device.id == Event.device_id)
        .where(Event.id.in_(matched_ids))
    ).all()
    by_id = {ev.id: _to_event_response(ev, camera_id=cam_id) for ev, cam_id in rows}

    hits: list[SearchHit] = []
    for eid, score in matches:
        ev_resp = by_id.get(eid)
        if ev_resp is not None:
            hits.append(SearchHit(event=ev_resp, score=score))

    return SearchResponse(query=f"similar_to:{event_id}", results=hits)


@router.delete("/{event_id}", status_code=status.HTTP_200_OK)
def delete_event(
    event_id: int,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    event = db.scalar(select(Event).where(Event.id == event_id))
    if not event:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found")

    snapshot_file = _resolve_snapshot_file(event.snapshot_path) if event.snapshot_path else None

    db.delete(event)
    db.add(
        AuditLog(
            user_id=admin_user.id,
            action="event_delete",
            detail=f"Deleted event id={event_id} type={event.event_type}",
            ip=_client_ip(request),
        )
    )
    db.commit()

    vector_index.remove(event_id)
    if snapshot_file and snapshot_file.exists():
        try:
            snapshot_file.unlink()
        except OSError:
            pass

    return {"status": "deleted", "event_id": event_id}
