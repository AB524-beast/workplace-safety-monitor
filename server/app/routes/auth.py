from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from slowapi import Limiter
from slowapi.util import get_remote_address
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import AuditLog, User
from app.schemas import LoginRequest, UserResponse
from app.security import create_session_token, decode_session_token, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])
limiter = Limiter(key_func=get_remote_address)


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _write_audit(db: Session, user_id: int | None, action: str, detail: str, ip: str) -> None:
    db.add(AuditLog(user_id=user_id, action=action, detail=detail, ip=ip))
    db.commit()


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")

    payload = decode_session_token(token)
    if not payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")

    try:
        user_id = int(payload["sub"])
    except (TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid session subject")

    user = db.scalar(select(User).where(User.id == user_id))
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")
    return current_user


@router.post("/login", response_model=UserResponse)
@limiter.limit("5/minute")
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> UserResponse:
    ip = _client_ip(request)
    user = db.scalar(select(User).where(User.username == payload.username))

    if not user or not verify_password(user.password_hash, payload.password):
        _write_audit(
            db,
            user_id=user.id if user else None,
            action="login_failed",
            detail=f"Failed login attempt for username '{payload.username}'",
            ip=ip,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    token = create_session_token(user.id, user.username, user.role)
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        max_age=settings.jwt_expire_minutes * 60,
        httponly=True,
        samesite="strict",
        secure=settings.cookie_secure,
        path="/",
    )
    _write_audit(
        db,
        user_id=user.id,
        action="login_success",
        detail=f"User '{user.username}' logged in",
        ip=ip,
    )
    return UserResponse.model_validate(user)


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    ip = _client_ip(request)
    token = request.cookies.get(settings.cookie_name)
    payload = decode_session_token(token) if token else None
    user_id = None
    if payload and "sub" in payload:
        try:
            user_id = int(payload["sub"])
        except (TypeError, ValueError):
            user_id = None

    response.delete_cookie(
        key=settings.cookie_name,
        httponly=True,
        samesite="strict",
        secure=settings.cookie_secure,
        path="/",
    )
    _write_audit(db, user_id=user_id, action="logout", detail="User logged out", ip=ip)
    return {"status": "logged_out"}


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)) -> UserResponse:
    return UserResponse.model_validate(current_user)

import re
from argon2 import PasswordHasher
from fastapi import HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from app.models import AuditLog, User
from app.rate_limit import get_real_client_ip, limiter

_reg_ph = PasswordHasher()
_USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")
_RESERVED_USERNAMES = {"admin", "administrator", "root", "system", "support", "superuser"}

class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=32)
    password: str = Field(..., min_length=8, max_length=128)
    confirm_password: str = Field(..., min_length=8, max_length=128)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        cleaned = value.strip()
        if not _USERNAME_RE.match(cleaned):
            raise ValueError("Username must be 3-32 characters and contain only letters, numbers, '.', '_', or '-'.")
        if cleaned.lower() in _RESERVED_USERNAMES:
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
def register_user(request: Request, payload: RegisterRequest, db: Session = Depends(get_db)):
    if payload.password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match.")
    existing = db.query(User).filter(func.lower(User.username) == payload.username.lower()).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with that username already exists.")
    new_user = User(username=payload.username, password_hash=_reg_ph.hash(payload.password), role="viewer")
    try:
        db.add(new_user)
        db.flush()
        db.add(AuditLog(user_id=new_user.id, action="auth.register", detail=f"Self-registered viewer account '{new_user.username}'", ip=get_real_client_ip(request)))
        db.commit()
        db.refresh(new_user)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with that username already exists.")
    return RegisterResponse(id=new_user.id, username=new_user.username, role=new_user.role, message="Account created successfully. You can now sign in.")
