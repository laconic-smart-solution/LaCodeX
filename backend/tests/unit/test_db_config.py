from pydantic import SecretStr

from app.core.config import Settings
from app.database.session import build_url


def _settings(**updates) -> Settings:
    base = dict(
        db_type="postgres",
        db_host="db.example",
        db_user="app",
        db_password=SecretStr("p@ss"),
        db_name="laconic_ai_workspace",
        db_port=5432,
    )
    base.update(updates)
    return Settings(**base)


def test_postgres_url_keeps_the_database_name():
    url = build_url(_settings())
    assert url.drivername == "postgresql+asyncpg"
    assert url.database == "laconic_ai_workspace"
    assert url.host == "db.example"


def test_oracle_url_uses_the_service_name():
    url = build_url(_settings(db_type="oracle", db_port=1521, db_name="LACONIC"))
    assert url.drivername == "oracle+oracledb"
    assert url.database is None
    assert url.query["service_name"] == "LACONIC"
    assert url.port == 1521


def test_oracle_identifiers_fit_12c():
    from app.models import Base

    too_long = []
    for table in Base.metadata.tables.values():
        if len(table.name) > 30:
            too_long.append(table.name)
        for column in table.columns:
            if len(column.name) > 30:
                too_long.append(f"{table.name}.{column.name}")
        for constraint in table.constraints:
            if constraint.name and len(constraint.name) > 30:
                too_long.append(constraint.name)
        for index in table.indexes:
            if index.name and len(index.name) > 30:
                too_long.append(index.name)
    assert too_long == []


def test_oracle_keeps_one_active_identity_per_user_and_kind():
    from app.models import Base

    indexes = {index.name: index for index in Base.metadata.tables["api_identities"].indexes}
    oracle_index = indexes["uq_api_id_user_kind_ora"]
    assert oracle_index.unique
    compiled = " ".join(str(expr) for expr in oracle_index.expressions)
    assert "CASE WHEN status = 'ACTIVE'" in compiled
