import importlib.util
from backend.database import normalize_postgres_url


def test_normalize_postgres_url_binds_installed_driver(monkeypatch):
    def _fake_find_spec(has_pg2: bool, has_pg3: bool):
        def _inner(name: str):
            if name == "psycopg2":
                return object() if has_pg2 else None
            if name == "psycopg":
                return object() if has_pg3 else None
            return None
        return _inner

    monkeypatch.setattr(importlib.util, "find_spec", _fake_find_spec(True, False))
    assert normalize_postgres_url("postgres://u:p@h:6543/db") == "postgresql+psycopg2://u:p@h:6543/db"
    assert normalize_postgres_url("postgresql+psycopg://u:p@h:6543/db") == "postgresql+psycopg2://u:p@h:6543/db"

    monkeypatch.setattr(importlib.util, "find_spec", _fake_find_spec(False, True))
    assert normalize_postgres_url("postgres://u:p@h:6543/db") == "postgresql+psycopg://u:p@h:6543/db"
    assert normalize_postgres_url("postgresql+psycopg2://u:p@h:6543/db") == "postgresql+psycopg://u:p@h:6543/db"
