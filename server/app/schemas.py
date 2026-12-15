from datetime import datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict


class EventType(str, Enum):
    FALL = "fall"
    NO_HELMET = "no_helmet"
    NO_VEST = "no_vest"
    RESTRICTED_ZONE = "restricted_zone"
    ZONE_INTRUSION = "zone_intrusion"
    FIRE_SMOKE = "fire_smoke"


class EventIngestMetadata(BaseModel):
    event_type: EventType
    confidence: float
    bbox: dict[str, Any] | list[Any] | str | None = None
    event_time: datetime


class EventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    device_id: int
    camera_id: str | None = None
    event_type: EventType
    confidence: float
    bbox_json: dict[str, Any] | list[Any] | str | None = None
    acknowledged: bool = False
    event_time: datetime
    created_at: datetime
    image_url: str


class EventIngestResponse(BaseModel):
    status: str
    event: EventResponse | None = None
    similarity: float | None = None


class EventListResponse(BaseModel):
    items: list[EventResponse]
    total: int
    limit: int
    offset: int


class SearchHit(BaseModel):
    event: EventResponse
    score: float


class SearchResponse(BaseModel):
    query: str
    results: list[SearchHit]


# Replace or refine the fields below to match your auth.py, devices.py, search.py, and stats.py routes:
class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    username: str
    password: str


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")

    id: int | None = None
    username: str | None = None
    role: str | None = None


class DeviceCreateRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

class DeviceUpdateRequest(BaseModel):
    name: str | None = None
    is_active: bool | None = None


class DeviceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    camera_id: str
    is_active: bool = True

class DeviceCreatedResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")


class SearchRequest(BaseModel):
    model_config = ConfigDict(extra="allow")


class HourlyStatPoint(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")


class StatsResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")


class AuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")