"""Structured JSON logging with a request id (PRD.md NFR-5).

Standard library only: no logging dependency was approved (D-17 rule 3).
The request id travels in a ContextVar so any log record inside the request
carries it without threading a parameter through every function.
"""

from __future__ import annotations

import contextvars
import json
import logging
import sys

request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")

_RESERVED = {
    "name", "msg", "args", "levelname", "levelno", "pathname", "filename", "module",
    "exc_info", "exc_text", "stack_info", "lineno", "funcName", "created", "msecs",
    "relativeCreated", "thread", "threadName", "processName", "process", "taskName",
    "message", "asctime",
    # uvicorn's DefaultFormatter adds this: the message again, with ANSI colour
    # codes. It would put raw escape sequences into every structured log line.
    "color_message",
}


class JsonLineFormatter(logging.Formatter):
    """One JSON object per line: timestamp, level, logger, message, request_id."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "request_id": request_id_var.get(),
        }
        for key, value in record.__dict__.items():
            if key not in _RESERVED and not key.startswith("_"):
                payload[key] = value
        if record.exc_info:
            payload["exc_type"] = record.exc_info[0].__name__ if record.exc_info[0] else None
        return json.dumps(payload, default=str)


def _safe_access_record(record: logging.LogRecord) -> bool:
    # Uvicorn includes the peer and the raw path/query. Neither is safe to log.
    if isinstance(record.args, tuple) and len(record.args) == 5:
        _, method, _, _, status = record.args
        record.method = method if method in {"GET", "POST", "PATCH", "DELETE", "PUT", "HEAD", "OPTIONS"} else "other"
        record.status = status
    record.msg, record.args = "HTTP response", ()
    return True


def configure_logging(level: str = "INFO") -> None:
    """Idempotent root-logger setup used by the app lifespan and by tests.

    It replaces *our own* handler and leaves every other root handler in place:

    * a fresh `StreamHandler(sys.stdout)` each time, because pytest swaps
      `sys.stdout` per test and a handler holding a closed stream would emit
      "I/O operation on closed file" logging errors;
    * other handlers (pytest's caplog handler, for one) survive, so tests can
      assert on records instead of scraping stdout;
    * exactly one JSON handler, however often this is called.

    uvicorn 0.55.0's LOGGING_CONFIG configures the `uvicorn*` loggers and no
    root handler, so under uvicorn the root logger ends up with this one only.
    """
    root = logging.getLogger()
    others = [h for h in root.handlers if not isinstance(h.formatter, JsonLineFormatter)]
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonLineFormatter())
    root.handlers[:] = [*others, handler]
    root.setLevel(level.upper())
    # SDK debug messages include entire Checkout responses; SQL result rows
    # can contain account details even when bind parameters are hidden.
    logging.getLogger("stripe").setLevel(logging.WARNING)
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)
    logging.getLogger("uvicorn.access").addFilter(_safe_access_record)

    # Uvicorn installs its own handlers (stderr, plain text) on the `uvicorn`
    # logger with propagate=False. Clearing only `uvicorn.access` is not enough:
    # a record with no handler on its own logger is handed to its *parent*, so
    # access lines would be formatted by `uvicorn`'s handler and never reach
    # root. All three loggers therefore drop their handlers and propagate, which
    # puts every line - app, uvicorn, access - through the one JSON formatter.
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        noisy = logging.getLogger(name)
        noisy.handlers[:] = []
        noisy.propagate = True
