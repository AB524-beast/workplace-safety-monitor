from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Device, Event, User
from app.routes.auth import get_current_user
from app.routes.events import _to_event_response
from app.schemas import SearchHit, SearchRequest, SearchResponse
from app.vector_index import vector_index
from app.vision_embed import embedder

router = APIRouter(prefix="/api", tags=["search"])


@router.post("/search", response_model=SearchResponse)
def search_events(
    payload: SearchRequest,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SearchResponse:
    query_vec = embedder.embed_text(payload.text)
    matches = vector_index.search(query_vec, k=payload.k)
    if not matches:
        return SearchResponse(query=payload.text, results=[])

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

    return SearchResponse(query=payload.text, results=hits)
