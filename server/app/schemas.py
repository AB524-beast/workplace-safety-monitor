from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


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
