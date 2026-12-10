"""The hand-written migration chain must produce exactly the model DDL.

Both sides are rendered by the same PostgreSQL dialect without touching a
database: the migration through Alembic's offline (`--sql`) mode, the models
through a mock engine. Statements are compared as sorted line sets so that
constraint ordering cannot cause a false failure, but a missing column, a wrong
type or a dropped CHECK constraint will.
"""

from __future__ import annotations

import contextlib
import io
import re
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_mock_engine

from app.db.base import Base
from app.models import ALL_MODELS  # noqa: F401 - registers every table

ROOT = Path(__file__).resolve().parents[2]
DUMMY_URL = "postgresql+psycopg://metering:dummy@localhost:5432/metering"
TABLE_RE = re.compile(r"CREATE TABLE (\w+) \((.*?)\n\);", re.DOTALL)


def _alembic_sql(monkeypatch, direction: str) -> str:
    monkeypatch.setenv("DATABASE_URL", DUMMY_URL)
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    buffer = io.StringIO()
    with contextlib.redirect_stdout(buffer):
        if direction == "up":
            command.upgrade(cfg, "head", sql=True)
        else:
            command.downgrade(cfg, "0003_receipt_payments:base", sql=True)
    return buffer.getvalue()


def _model_sql() -> str:
    lines: list[str] = []

    def dump(sql, *args, **kwargs) -> None:
        lines.append(str(sql.compile(dialect=engine.dialect)).strip())

    engine = create_mock_engine("postgresql+psycopg://", dump)
    Base.metadata.create_all(engine, checkfirst=False)
    return "\n".join(line + ";" for line in lines)


def _tables(sql: str) -> dict[str, set[str]]:
    parsed: dict[str, set[str]] = {}
    for name, body in TABLE_RE.findall(sql):
        parsed[name] = {line.strip().rstrip(",") for line in body.splitlines() if line.strip()}
    # Apply the subsequent revision's table alterations to the initial CREATEs.
    for table, operation in re.findall(r"ALTER TABLE (\w+) (.*?);", sql, re.DOTALL):
        if operation.startswith("ADD COLUMN "):
            parsed[table].add(operation.removeprefix("ADD COLUMN "))
        elif operation.startswith("ADD CONSTRAINT "):
            parsed[table].add(operation.removeprefix("ADD "))
        elif operation.startswith("DROP CONSTRAINT "):
            name = operation.removeprefix("DROP CONSTRAINT ")
            parsed[table] = {line for line in parsed[table] if not line.startswith(f"CONSTRAINT {name} ")}
        elif match := re.fullmatch(r"ALTER COLUMN (\w+) SET DEFAULT (\w+)", operation):
            column, default = match.groups()
            parsed[table] = {re.sub(r"DEFAULT \w+", f"DEFAULT {default}", line) if line.startswith(column + " ")
                             else line for line in parsed[table]}
    return parsed


def _indexes(sql: str) -> set[str]:
    return {
        re.sub(r"\s+", " ", line.strip().rstrip(";"))
        for line in sql.splitlines()
        if line.strip().startswith(("CREATE INDEX", "CREATE UNIQUE INDEX"))
    }


def test_upgrade_creates_every_table_with_identical_columns(monkeypatch) -> None:
    from_migration = _tables(_alembic_sql(monkeypatch, "up"))
    from_models = _tables(_model_sql())
    assert set(from_migration) - {"alembic_version"} == set(from_models)
    for table, model_lines in sorted(from_models.items()):
        assert from_migration[table] == model_lines, (
            f"{table} differs: only-in-migration="
            f"{sorted(from_migration[table] - model_lines)} "
            f"only-in-models={sorted(model_lines - from_migration[table])}"
        )


def test_upgrade_creates_the_same_indexes(monkeypatch) -> None:
    assert _indexes(_alembic_sql(monkeypatch, "up")) == _indexes(_model_sql())


def test_upgrade_stamps_the_revision(monkeypatch) -> None:
    sql = _alembic_sql(monkeypatch, "up")
    assert "CREATE TABLE alembic_version" in sql
    assert "INSERT INTO alembic_version (version_num) VALUES ('0001_initial_schema')" in sql


def test_downgrade_drops_all_tables(monkeypatch) -> None:
    sql = _alembic_sql(monkeypatch, "down")
    dropped = set(re.findall(r"DROP TABLE (\w+)", sql))
    assert set(Base.metadata.tables) <= dropped
