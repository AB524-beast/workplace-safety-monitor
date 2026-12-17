import re

from argon2 import PasswordHasher
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AuditLog, User
from app.rate_limit import get_real_client_ip, limiter

router = APIRouter(prefix="/api/auth", tags=["auth"])
ph = PasswordHasher()

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")
RESERVED_USERNAMES = {"admin", "administrator", "root", "system", "support", "superuser"}


class RegisterRequest(BaseModel):
username: str = Field(..., min_length=3, max_length=32)
password: str = Field(..., min_length=8, max_length=128)
confirm_password: str = Field(..., min_length=8, max_length=128)

@field_validator("username")
@classmethod
def validate_username(cls, value: str) -> str:
    cleaned = value.strip()
    if not USERNAME_RE.match(cleaned):
        raise ValueError(
            "Username must be 3-32 characters and contain only letters, numbers, '.', '_', or '-'."
        )
    if cleaned.lower() in RESERVED_USERNAMES:
        raise ValueError("This username is reserved.")
    return cleaned

@field_validator("password")
@classmethod
def validate_password(cls, value: str) -> str:
    if not re.search(r"[A-Z]", value):
        raise ValueError("Password must include at least one uppercase letter.")
    if not re.search(r"[a-z]", value):
        raise ValueError("Password must include at least one lowercase letter.")
    if not re.search(r"\d", value):
        raise ValueError("Password must include at least one number.")
    if not re.search(r"[^A-Za-z0-9]", value):
        raise ValueError("Password must include at least one special character.")
    return value


class RegisterResponse(BaseModel):
id: int
username: str
role: str
message: str


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("5/minute")
def register_user(
request: Request,
payload: RegisterRequest,
db: Session = Depends(get_db),
):
if payload.password != payload.confirm_password:
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Passwords do not match.",
    )

existing = (
    db.query(User)
    .filter(func.lower(User.username) == payload.username.lower())
    .first()
)
if existing:
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="An account with that username already exists.",
    )

new_user = User(
    username=payload.username,
    password_hash=ph.hash(payload.password),
    role="viewer",
)

try:
    db.add(new_user)
    db.flush()

    db.add(
        AuditLog(
            user_id=new_user.id,
            action="auth.register",
            detail=f"Self-registered viewer account '{new_user.username}'",
            ip=get_real_client_ip(request),
        )
    )
    db.commit()
    db.refresh(new_user)
except IntegrityError:
    db.rollback()
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="An account with that username already exists.",
    )

return RegisterResponse(
    id=new_user.id,
    username=new_user.username,
    role=new_user.role,
    message="Account created successfully. You can now sign in.",
)