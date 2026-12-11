from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AuditLog, Device, User
from app.routes.auth import require_admin
from app.schemas import DeviceCreateRequest, DeviceCreatedResponse, DeviceResponse, DeviceUpdateRequest
from app.security import generate_api_key, hash_api_key, verify_api_key_hash

router = APIRouter(prefix="/api/devices", tags=["devices"])


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def get_active_device(
    x_device_key: str | None = Header(default=None, alias="X-Device-Key"),
    db: Session = Depends(get_db),
) -> Device:
    if not x_device_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-Device-Key header",
        )

    key_hash = hash_api_key(x_device_key)
    device = db.scalar(select(Device).where(Device.api_key_hash == key_hash))
    if not device or not verify_api_key_hash(x_device_key, device.api_key_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid device API key",
        )

    if not device.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Device is inactive",
        )

    device.last_seen = datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()
    db.refresh(device)
    return device


@router.post("", response_model=DeviceCreatedResponse, status_code=status.HTTP_201_CREATED)
def create_device(
    payload: DeviceCreateRequest,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> DeviceCreatedResponse:
    raw_api_key = generate_api_key()
    device = Device(
        name=payload.name,
        camera_id=payload.camera_id,
        api_key_hash=hash_api_key(raw_api_key),
        is_active=True,
    )
    db.add(device)
    try:
        db.flush()
        db.add(
            AuditLog(
                user_id=admin_user.id,
                action="device_create",
                detail=f"Created device id={device.id} camera_id={device.camera_id} name={device.name}",
                ip=_client_ip(request),
            )
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A device with this camera_id already exists",
        )

    db.refresh(device)
    return DeviceCreatedResponse(
        id=device.id,
        name=device.name,
        camera_id=device.camera_id,
        is_active=device.is_active,
        created_at=device.created_at,
        last_seen=device.last_seen,
        api_key=raw_api_key,
    )


@router.get("", response_model=list[DeviceResponse])
def list_devices(
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[DeviceResponse]:
    devices = db.scalars(select(Device).order_by(Device.id.asc())).all()
    return [DeviceResponse.model_validate(d) for d in devices]


@router.patch("/{device_id}", response_model=DeviceResponse)
def update_device(
    device_id: int,
    payload: DeviceUpdateRequest,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> DeviceResponse:
    device = db.scalar(select(Device).where(Device.id == device_id))
    if not device:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device not found")

    changes: list[str] = []
    if payload.name is not None:
        device.name = payload.name
        changes.append(f"name={payload.name}")
    if payload.is_active is not None:
        device.is_active = payload.is_active
        changes.append(f"is_active={payload.is_active}")

    if changes:
        db.add(
            AuditLog(
                user_id=admin_user.id,
                action="device_update",
                detail=f"Updated device id={device.id} camera_id={device.camera_id} ({', '.join(changes)})",
                ip=_client_ip(request),
            )
        )
    db.commit()
    db.refresh(device)
    return DeviceResponse.model_validate(device)
