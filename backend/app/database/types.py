"""Column types that stay native on PostgreSQL and portable on Oracle."""

from __future__ import annotations

from sqlalchemy import JSON, String, Uuid
from sqlalchemy.dialects.postgresql import INET, JSONB

# PostgreSQL keeps UUID and JSONB. Oracle stores UUID as CHAR(32) and JSON as text.
UUID = Uuid(as_uuid=True)
JSONDoc = JSON().with_variant(JSONB(), "postgresql")
IPAddress = String(45).with_variant(INET(), "postgresql")
