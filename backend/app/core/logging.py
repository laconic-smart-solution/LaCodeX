"""Structured (JSON) logging configuration that works on Windows consoles and files."""

from __future__ import annotations

import contextvars
import json
import logging
import re
import sys
from datetime import UTC, datetime

request_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar("request_id", default=None)

_RESERVED = set(logging.LogRecord("", 0, "", 0, "", (), None).__dict__) | {"message", "asctime"}


_QUERY_SECRET = re.compile(r"((?:access_token|token|api_key|key)=)[^&\s\"']+", re.IGNORECASE)


class SecretScrubFilter(logging.Filter):
    """Remove credentials from every log line, including uvicorn's request lines.

    Browsers pass the WebSocket token as ``?access_token=``; uvicorn logs the full path.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        from app.security.redaction import redact_text

        try:
            message = record.getMessage()
        except Exception:  # noqa: BLE001 - never drop a log line because of formatting
            return True
        cleaned = redact_text(_QUERY_SECRET.sub(r"\1[REDACTED]", message))
        if cleaned != message:
            record.msg, record.args = cleaned, ()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        rid = request_id_var.get()
        if rid:
            payload["request_id"] = rid
        for key, value in record.__dict__.items():
            if key not in _RESERVED and not key.startswith("_"):
                payload[key] = value
        if record.exc_info:
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str, ensure_ascii=False)


def configure_logging(level: str = "INFO", json_output: bool = True) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.addFilter(SecretScrubFilter())
    handler.setFormatter(
        JsonFormatter() if json_output else logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
    )
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level.upper())
    for noisy in ("httpx", "httpcore", "asyncio"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
