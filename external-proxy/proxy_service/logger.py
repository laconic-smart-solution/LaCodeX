from __future__ import annotations

import logging
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path

from .config import redact_secrets


def build_proxy_logger(log_dir: Path, logger_name: str = "external_proxy.calls") -> logging.Logger:
    """Create a dedicated call logger writing to both console (stdout) and daily rotating logs/proxy.log."""
    log_dir.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger(logger_name)
    logger.setLevel(logging.INFO)
    logger.propagate = False

    # Close existing handlers if reloaded in tests
    for h in list(logger.handlers):
        logger.removeHandler(h)
        try:
            h.close()
        except Exception:
            pass

    formatter = logging.Formatter(
        fmt="%(asctime)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    console_handler = logging.StreamHandler()
    console_handler.setLevel(logging.INFO)
    console_handler.setFormatter(formatter)
    logger.addHandler(console_handler)

    file_handler = TimedRotatingFileHandler(
        filename=str(log_dir / "proxy.log"),
        when="midnight",
        interval=1,
        backupCount=14,
        encoding="utf-8",
    )
    file_handler.setLevel(logging.INFO)
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)

    return logger


def format_call_log(
    *,
    app_name: str,
    call_number: int,
    today_number: int,
    method: str,
    path: str,
    upstream: str,
    status_code: int,
    duration_ms: int,
    is_stream: bool = False,
    error: str | None = None,
) -> str:
    stream_tag = " | stream" if is_stream else ""
    err_tag = f" | err={redact_secrets(error)}" if error else ""
    safe_path = redact_secrets(path)
    return (
        f"APP={app_name} | CALLED={call_number} (today={today_number}) | "
        f"{method} {safe_path} -> {upstream} | status={status_code} | {duration_ms}ms"
        f"{stream_tag}{err_tag}"
    )
