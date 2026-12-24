"""Copy every application row from PostgreSQL into Oracle.

Reads the source and target from the environment so passwords stay out of this file:

  PG_HOST PG_PORT PG_NAME PG_USER PG_PASSWORD PG_SCHEMA
  ORA_HOST ORA_PORT ORA_SERVICE ORA_USER ORA_PASSWORD
"""

from __future__ import annotations

import asyncio
import json
import os
from decimal import Decimal
from ipaddress import IPv4Address, IPv6Address

from pydantic import SecretStr
from sqlalchemy import JSON, text

from app.core.config import Settings
from app.database.bootstrap import ensure_oracle_schema
from app.database.session import Database
from app.models import Base


def _settings(kind: str) -> Settings:
    if kind == "postgres":
        return Settings(
            db_type="postgres",
            db_host=os.environ["PG_HOST"],
            db_port=int(os.environ["PG_PORT"]),
            db_name=os.environ["PG_NAME"],
            db_user=os.environ["PG_USER"],
            db_password=SecretStr(os.environ["PG_PASSWORD"]),
            db_schema=os.environ.get("PG_SCHEMA", "laconic"),
        )
    return Settings(
        db_type="oracle",
        db_host=os.environ["ORA_HOST"],
        db_port=int(os.environ["ORA_PORT"]),
        db_name=os.environ["ORA_SERVICE"],
        db_user=os.environ["ORA_USER"],
        db_password=SecretStr(os.environ["ORA_PASSWORD"]),
    )


def _plain(column, value):
    if value is None or isinstance(value, Decimal):
        return value
    if isinstance(value, (IPv4Address, IPv6Address)):
        return str(value)
    if isinstance(value, (bytes, bytearray)):
        value = value.decode()
    if isinstance(value, str) and (isinstance(column.type, JSON) or value[:1] in "{["):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


async def copy() -> None:
    source = Database(_settings("postgres"))
    target = Database(_settings("oracle"))
    schema = source.settings.db_schema
    try:
        await ensure_oracle_schema(target.engine, target.settings)
        async with source.engine.connect() as src, target.engine.begin() as dst:
            await src.execute(text(f'SET search_path TO "{schema}"'))
            for table in Base.metadata.sorted_tables:
                if not schema.isidentifier() or not table.name.isidentifier():
                    raise ValueError("Refusing an unexpected table name")
                query = text(f'SELECT * FROM "{schema}"."{table.name}"')  # noqa: S608
                rows = (await src.execute(query)).mappings().all()
                if not rows:
                    print(f"{table.name} 0")
                    continue
                columns = {column.name: column for column in table.columns}
                payload = [
                    {key: _plain(columns[key], value) for key, value in row.items()}
                    for row in rows
                ]
                deferred = []
                if table.name == "users":
                    for row in payload:
                        if row.get("claude_eligibility_updated_by"):
                            deferred.append((row["id"], row["claude_eligibility_updated_by"]))
                            row["claude_eligibility_updated_by"] = None
                if table.name == "pricing_sections":
                    # The new schema starts with default text. Keep the source text instead.
                    await dst.execute(table.delete())
                await dst.execute(table.insert(), payload)
                for user_id, updated_by in deferred:
                    await dst.execute(
                        table.update().where(table.c.id == user_id).values(claude_eligibility_updated_by=updated_by)
                    )
                print(f"{table.name} {len(payload)}")
            for table in Base.metadata.sorted_tables:
                source_count = (
                    await src.execute(text(f'SELECT count(*) FROM "{schema}"."{table.name}"'))  # noqa: S608
                ).scalar_one()
                target_count = (await dst.execute(text(f"SELECT count(*) FROM {table.name}"))).scalar_one()  # noqa: S608
                if source_count != target_count:
                    raise RuntimeError(f"{table.name}: postgres {source_count}, oracle {target_count}")
                print(f"verified {table.name} {target_count}")
    finally:
        await source.dispose()
        await target.dispose()


if __name__ == "__main__":
    asyncio.run(copy())
