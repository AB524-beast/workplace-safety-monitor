from collections.abc import Generator
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import NullPool

from app.config import settings

SUPABASE_PROJECT_REF = "powionprkotdtyokwfzr"


def _prepare_database_url(raw_url: str) -> str:
    url = raw_url.strip()

    if url.startswith("postgres://"):
        url = "postgresql+psycopg2://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg2://" + url[len("postgresql://") :]

    if url.startswith("postgresql+psycopg2://"):
        parts = urlsplit(url)
        query_params = dict(parse_qsl(parts.query, keep_blank_values=True))
        query_params.setdefault("sslmode", "require")
        url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query_params), parts.fragment))

    return url


def _is_transaction_pooler(prepared_url: str) -> bool:
    if not prepared_url.startswith("postgresql+psycopg2://"):
        return False
    parts = urlsplit(prepared_url)
    host = (parts.hostname or "").lower()
    return parts.port == 6543 and ("pooler" in host or SUPABASE_PROJECT_REF in host)


def _build_engine():
    db_url = _prepare_database_url(settings.database_url)

    if _is_transaction_pooler(db_url):
        return create_engine(
            db_url,
            poolclass=NullPool,
        )

    return create_engine(
        db_url,
        pool_pre_ping=True,
        pool_recycle=1800,
    )


engine = _build_engine()

SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, class_=Session)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()