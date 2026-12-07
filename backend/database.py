import os
import importlib.util
import logging
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base

logger = logging.getLogger("insightai.database")


def normalize_postgres_url(raw_url: str) -> str:
    """
    Normalizes postgres/postgresql connection URIs so SQLAlchemy 2.0 and 2.1+
    always bind to an installed PostgreSQL DBAPI driver (preferring psycopg2
    for Supavisor pooler compatibility, falling back to psycopg v3 if needed).
    """
    url = (raw_url or "").strip()
    if not url:
        return ""

    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql://", 1)

    has_psycopg2 = importlib.util.find_spec("psycopg2") is not None
    has_psycopg3 = importlib.util.find_spec("psycopg") is not None

    if url.startswith("postgresql+psycopg://") and not has_psycopg3 and has_psycopg2:
        url = url.replace("postgresql+psycopg://", "postgresql+psycopg2://", 1)
    elif url.startswith("postgresql+psycopg2://") and not has_psycopg2 and has_psycopg3:
        url = url.replace("postgresql+psycopg2://", "postgresql+psycopg://", 1)
    elif url.startswith("postgresql://"):
        if has_psycopg2:
            url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
        elif has_psycopg3:
            url = url.replace("postgresql://", "postgresql+psycopg://", 1)

    return url


# Check for Supabase PostgreSQL URL, fallback to local SQLite for Guest/Demo Mode
SUPABASE_URL = normalize_postgres_url(os.getenv("SUPABASE_DATABASE_URL", ""))

if SUPABASE_URL:
    # Auto-encode unescaped '@' in password if multiple '@' symbols exist in URI
    prefix, _, rest = SUPABASE_URL.partition("://")
    if rest.count("@") > 1:
        userinfo, host_part = rest.rsplit("@", 1)
        if ":" in userinfo:
            user, password = userinfo.split(":", 1)
            import urllib.parse
            password = urllib.parse.quote_plus(urllib.parse.unquote(password))
            SUPABASE_URL = f"{prefix}://{user}:{password}@{host_part}"

    DATABASE_URL = SUPABASE_URL
    logger.info("Connecting to Supabase PostgreSQL Database.")
    engine = create_engine(DATABASE_URL, pool_pre_ping=True, pool_size=10, max_overflow=20)
else:
    # Guest / Demo Mode SQLite database
    if os.environ.get("VERCEL"):
        SQLITE_PATH = "/tmp/insightai_persistence.db"
    else:
        SQLITE_PATH = os.path.join(os.path.dirname(__file__), "insightai_persistence.db")
    DATABASE_URL = f"sqlite:///{SQLITE_PATH}"
    logger.info("No Supabase URL found. Initializing Guest Mode SQLite Persistence at '%s'.", SQLITE_PATH)
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def run_auto_migrations(target_engine):
    """
    Ensures existing PostgreSQL or SQLite tables get newly added columns
    without requiring manual database resets or Alembic migrations.
    """
    from sqlalchemy import text
    is_sqlite = target_engine.dialect.name == "sqlite"

    columns_to_add = [
        # Table: query_history
        ("query_history", "explanation", "TEXT"),
        ("query_history", "execution_time_ms", "INTEGER DEFAULT 0"),
        ("query_history", "chart_type", "VARCHAR(50) DEFAULT 'bar'"),
        ("query_history", "result_row_count", "INTEGER DEFAULT 0"),
        ("query_history", "status", "VARCHAR(20) DEFAULT 'success'"),
        ("query_history", "dataset_id", "VARCHAR(128)"),
        ("query_history", "dataset_name", "VARCHAR(255)"),

        # Table: imported_datasets
        ("imported_datasets", "data_rows_json", "JSONB" if not is_sqlite else "TEXT"),
        ("imported_datasets", "description", "TEXT"),
        ("imported_datasets", "summary_json", "JSONB" if not is_sqlite else "TEXT"),
        ("imported_datasets", "schema_json", "JSONB" if not is_sqlite else "TEXT"),
        ("imported_datasets", "imported_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP"),
        ("imported_datasets", "updated_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP"),

        # Table: users
        ("users", "last_opened_project_id", "VARCHAR(36)"),
        ("users", "role", "VARCHAR(100) DEFAULT 'Enterprise Data Analyst'"),
        ("users", "company", "VARCHAR(255) DEFAULT 'InsightAI Workspace'"),

        # Table: saved_dashboards
        ("saved_dashboards", "pinned_cards_json", "JSONB" if not is_sqlite else "TEXT"),
        ("saved_dashboards", "layout_json", "JSONB" if not is_sqlite else "TEXT"),
        ("saved_dashboards", "filters_json", "JSONB" if not is_sqlite else "TEXT"),
    ]

    if is_sqlite:
        with target_engine.begin() as conn:
            for table, col, col_type in columns_to_add:
                try:
                    res = conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
                    existing_cols = [r[1] for r in res]
                    if col not in existing_cols:
                        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {col_type}"))
                        logger.info(f"SQLite Migration: Added column '{col}' to table '{table}'.")
                except Exception as err:
                    logger.debug(f"Auto-migration note for {table}.{col}: {err}")
        return

    # PostgreSQL: inspect existing columns & RLS flags read-only first to avoid taking
    # unnecessary AccessExclusiveLocks across multiple tables on every startup.
    existing_map = {}
    rls_map = {}
    with target_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT table_name, column_name FROM information_schema.columns "
                "WHERE table_schema = 'public'"
            )
        ).fetchall()
        for tbl_name, col_name in rows:
            existing_map.setdefault(tbl_name, set()).add(col_name)

        rls_rows = conn.execute(
            text(
                "SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public'"
            )
        ).fetchall()
        for tbl_name, has_rls in rls_rows:
            rls_map[tbl_name] = bool(has_rls)

    for table, col, col_type in columns_to_add:
        if table not in existing_map or col in existing_map[table]:
            continue
        try:
            with target_engine.begin() as conn:
                try:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} {col_type};"))
                except Exception:
                    if "JSONB" in col_type:
                        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col} JSON;"))
                logger.info(f"PostgreSQL Migration: Added column '{col}' to table '{table}'.")
        except Exception as err:
            logger.debug(f"Auto-migration note for {table}.{col}: {err}")

    managed_tables = [
        "users",
        "projects",
        "data_sources",
        "imported_datasets",
        "query_history",
        "saved_dashboards",
        "user_preferences",
    ]
    for tbl in managed_tables:
        if tbl in rls_map and not rls_map[tbl]:
            try:
                with target_engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE IF EXISTS public.{tbl} ENABLE ROW LEVEL SECURITY;"))
                    conn.execute(text(f"REVOKE ALL ON TABLE public.{tbl} FROM anon;"))
                    logger.info(f"Supabase Security: Enabled RLS on 'public.{tbl}'.")
            except Exception as rls_err:
                logger.debug(f"RLS auto-enforcement note for public.{tbl}: {rls_err}")

def get_db():
    """
    FastAPI dependency delivering database session per request.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
