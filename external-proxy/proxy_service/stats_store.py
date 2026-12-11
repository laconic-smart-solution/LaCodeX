from __future__ import annotations

import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


class StatsStore:
    """Thread-safe SQLite store for persistent per-app call counts and recent call logs."""

    MAX_LOG_ROWS = 10_000

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                PRAGMA journal_mode=WAL;

                CREATE TABLE IF NOT EXISTS app_counters (
                    app_name TEXT PRIMARY KEY,
                    total_calls INTEGER NOT NULL DEFAULT 0,
                    today_date TEXT NOT NULL,
                    today_calls INTEGER NOT NULL DEFAULT 0,
                    success_calls INTEGER NOT NULL DEFAULT 0,
                    error_calls INTEGER NOT NULL DEFAULT 0,
                    total_duration_ms INTEGER NOT NULL DEFAULT 0,
                    total_bytes_out INTEGER NOT NULL DEFAULT 0,
                    last_called_at TEXT
                );

                CREATE TABLE IF NOT EXISTS call_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    called_at TEXT NOT NULL,
                    app_name TEXT NOT NULL,
                    call_number INTEGER NOT NULL,
                    today_number INTEGER NOT NULL,
                    upstream TEXT NOT NULL,
                    method TEXT NOT NULL,
                    path TEXT NOT NULL,
                    status_code INTEGER NOT NULL,
                    duration_ms INTEGER NOT NULL,
                    bytes_out INTEGER NOT NULL DEFAULT 0,
                    is_stream INTEGER NOT NULL DEFAULT 0,
                    error_summary TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_call_logs_app ON call_logs (app_name, id DESC);
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def increment_call(self, app_name: str) -> tuple[int, int]:
        """Atomically increment total & today call counters for an app. Returns (total, today)."""
        today = _today_str()
        now = _utc_now_iso()
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("BEGIN IMMEDIATE")
            row = cur.execute(
                "SELECT total_calls, today_date, today_calls FROM app_counters WHERE app_name = ?",
                (app_name,),
            ).fetchone()
            if row is None:
                total = 1
                today_count = 1
                cur.execute(
                    """
                    INSERT INTO app_counters (app_name, total_calls, today_date, today_calls, last_called_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (app_name, total, today, today_count, now),
                )
            else:
                total = int(row["total_calls"]) + 1
                today_count = (int(row["today_calls"]) + 1) if row["today_date"] == today else 1
                cur.execute(
                    """
                    UPDATE app_counters
                    SET total_calls = ?, today_date = ?, today_calls = ?, last_called_at = ?
                    WHERE app_name = ?
                    """,
                    (total, today, today_count, now, app_name),
                )
            self._conn.commit()
            return total, today_count

    def record_completion(
        self,
        *,
        app_name: str,
        call_number: int,
        today_number: int,
        upstream: str,
        method: str,
        path: str,
        status_code: int,
        duration_ms: int,
        bytes_out: int,
        is_stream: bool,
        error_summary: str | None = None,
    ) -> None:
        now = _utc_now_iso()
        is_error = 1 if (status_code >= 400 or error_summary) else 0
        is_ok = 0 if is_error else 1
        with self._lock:
            cur = self._conn.cursor()
            cur.execute(
                """
                UPDATE app_counters
                SET success_calls = success_calls + ?,
                    error_calls = error_calls + ?,
                    total_duration_ms = total_duration_ms + ?,
                    total_bytes_out = total_bytes_out + ?,
                    last_called_at = ?
                WHERE app_name = ?
                """,
                (is_ok, is_error, max(0, duration_ms), max(0, bytes_out), now, app_name),
            )
            cur.execute(
                """
                INSERT INTO call_logs (
                    called_at, app_name, call_number, today_number,
                    upstream, method, path, status_code, duration_ms,
                    bytes_out, is_stream, error_summary
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now,
                    app_name,
                    call_number,
                    today_number,
                    upstream,
                    method,
                    path,
                    status_code,
                    max(0, duration_ms),
                    max(0, bytes_out),
                    1 if is_stream else 0,
                    error_summary,
                ),
            )
            # Keep table bounded
            cur.execute(
                """
                DELETE FROM call_logs
                WHERE id <= (SELECT MAX(id) - ? FROM call_logs)
                """,
                (self.MAX_LOG_ROWS,),
            )
            self._conn.commit()

    def get_app_stats(self, registered_apps: list[str] | None = None) -> list[dict[str, Any]]:
        today = _today_str()
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM app_counters ORDER BY total_calls DESC, app_name ASC"
            ).fetchall()

        by_name: dict[str, dict[str, Any]] = {}
        for r in rows:
            total = int(r["total_calls"])
            completed = int(r["success_calls"]) + int(r["error_calls"])
            avg_ms = round(int(r["total_duration_ms"]) / completed, 1) if completed > 0 else 0.0
            today_calls = int(r["today_calls"]) if r["today_date"] == today else 0
            by_name[r["app_name"]] = {
                "app_name": r["app_name"],
                "called_times": total,
                "today_calls": today_calls,
                "success_calls": int(r["success_calls"]),
                "error_calls": int(r["error_calls"]),
                "avg_duration_ms": avg_ms,
                "total_bytes_out": int(r["total_bytes_out"]),
                "last_called_at": r["last_called_at"],
            }

        for name in registered_apps or []:
            if name not in by_name:
                by_name[name] = {
                    "app_name": name,
                    "called_times": 0,
                    "today_calls": 0,
                    "success_calls": 0,
                    "error_calls": 0,
                    "avg_duration_ms": 0.0,
                    "total_bytes_out": 0,
                    "last_called_at": None,
                }

        return sorted(by_name.values(), key=lambda x: (-x["called_times"], x["app_name"]))

    def get_recent_logs(self, *, app_name: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        bounded = max(1, min(limit, 500))
        with self._lock:
            if app_name:
                rows = self._conn.execute(
                    "SELECT * FROM call_logs WHERE app_name = ? ORDER BY id DESC LIMIT ?",
                    (app_name, bounded),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM call_logs ORDER BY id DESC LIMIT ?",
                    (bounded,),
                ).fetchall()
        return [
            {
                "id": int(r["id"]),
                "called_at": r["called_at"],
                "app_name": r["app_name"],
                "call_number": int(r["call_number"]),
                "today_number": int(r["today_number"]),
                "upstream": r["upstream"],
                "method": r["method"],
                "path": r["path"],
                "status_code": int(r["status_code"]),
                "duration_ms": int(r["duration_ms"]),
                "bytes_out": int(r["bytes_out"]),
                "is_stream": bool(r["is_stream"]),
                "error_summary": r["error_summary"],
            }
            for r in rows
        ]
