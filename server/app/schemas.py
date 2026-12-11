from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field


EventType = Literal["no_helmet", "zone_intrusion", "no_vest"]


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=256)


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    role: Literal["admin", "viewer"]
    created_at: datetime


class AuthStatusResponse(BaseModel):
    authenticated: bool
    user: UserResponse | None = None


class DeviceCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    camera_id: str = Field(..., min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")


class DeviceUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    is_active: bool | None = None


class DeviceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    camera_id: str
    is_active: bool
    created_at: datetime
    last_seen: datetime | None = None


class DeviceCreatedResponse(DeviceResponse):
    api_key: str


class EventIngestMetadata(BaseModel):
    event_type: EventType
    confidence: float = Field(..., ge=0.0, le=1.0)
    bbox: dict[str, Any]
    event_time: datetime


class EventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    device_id: int
    camera_id: str | None = None
    event_type: EventType
    confidence: float
    bbox_json: dict[str, Any]
    event_time: datetime
    created_at: datetime
    image_url: str


class EventIngestResponse(BaseModel):
    status: Literal["created", "duplicate_suppressed"]
    event: EventResponse | None = None
    similarity: float | None = None


class EventListResponse(BaseModel):
    items: list[EventResponse]
    total: int
    limit: int
    offset: int


class SearchRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=500)
    k: int = Field(default=10, ge=1, le=50)


class SearchHit(BaseModel):
    event: EventResponse
    score: float


class SearchResponse(BaseModel):
    query: str | None = None
    results: list[SearchHit]


class HourlyStatPoint(BaseModel):
    hour: str
    no_helmet: int = 0
    zone_intrusion: int = 0
    no_vest: int = 0


class StatsResponse(BaseModel):
    hours: list[HourlyStatPoint]


class AuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int | None = None
    action: str
    detail: str
    ip: str
    created_at: datetime
