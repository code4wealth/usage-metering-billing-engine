"""JSON-lines logging on stdout (Phase 2, PRD NFR-5) - including uvicorn's lines.

Uvicorn installs its own plain-text handlers on the `uvicorn` logger with
propagate=False. A record whose logger has no handler is passed to its *parent*,
so clearing only `uvicorn.access` lets access lines be formatted by `uvicorn`'s
handler instead of ours. These tests pin the fix; the global logging state they
touch is restored afterwards.
"""

from __future__ import annotations

import json
import logging

import pytest

from app.core.logging import JsonLineFormatter, configure_logging, request_id_var

UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access")


@pytest.fixture(autouse=True)
def restore_logging():
    root = logging.getLogger()
    saved_root = (root.handlers[:], root.level)
    saved = [(name, logging.getLogger(name).handlers[:], logging.getLogger(name).propagate)
             for name in UVICORN_LOGGERS]
    token = request_id_var.set("-")
    yield
    request_id_var.reset(token)
    root.handlers[:], root.level = saved_root
    for name, handlers, propagate in saved:
        logger = logging.getLogger(name)
        logger.handlers[:] = handlers
        logger.propagate = propagate


def _json_handlers() -> list[logging.Handler]:
    return [h for h in logging.getLogger().handlers if isinstance(h.formatter, JsonLineFormatter)]


def test_exactly_one_json_handler_however_often_it_is_called() -> None:
    configure_logging("INFO")
    configure_logging("DEBUG")
    assert len(_json_handlers()) == 1
    assert logging.getLogger().level == logging.DEBUG


def test_foreign_root_handlers_survive() -> None:
    """Replacing the whole handler list used to delete pytest's caplog handler,
    which made log assertions impossible."""
    foreign = logging.NullHandler()
    logging.getLogger().addHandler(foreign)
    configure_logging("INFO")
    handlers = logging.getLogger().handlers
    assert foreign in handlers
    assert len(_json_handlers()) == 1


def test_uvicorn_loggers_hand_everything_to_the_root_handler() -> None:
    configure_logging("INFO")
    for name in UVICORN_LOGGERS:
        logger = logging.getLogger(name)
        assert logger.handlers == [], f"{name} must not format its own records"
        assert logger.propagate is True, f"{name} must reach the root handler"


def test_app_and_uvicorn_records_both_come_out_as_json_on_stdout(capsys) -> None:
    configure_logging("INFO")
    logging.getLogger("app.probe").info("app line")
    logging.getLogger("uvicorn.access").info("127.0.0.1:1 - \"GET /health HTTP/1.1\" 200")

    lines = [line for line in capsys.readouterr().out.splitlines() if line.strip()]
    assert len(lines) == 2, lines
    for line in lines:
        entry = json.loads(line)  # raises if any line is not JSON
        assert {"ts", "level", "logger", "message", "request_id"} <= set(entry)
    assert json.loads(lines[0])["logger"] == "app.probe"
    assert json.loads(lines[1])["logger"] == "uvicorn.access"


def test_the_request_id_contextvar_reaches_the_line(capsys) -> None:
    configure_logging("INFO")
    token = request_id_var.set("11111111-2222-4333-8444-555555555555")
    try:
        logging.getLogger("app.probe").warning("inside a request")
    finally:
        request_id_var.reset(token)
    entry = json.loads(capsys.readouterr().out.strip())
    assert entry["request_id"] == "11111111-2222-4333-8444-555555555555"
    assert entry["level"] == "WARNING"


def test_access_and_provider_logs_hide_raw_targets_and_bodies(capsys) -> None:
    configure_logging("DEBUG")
    logging.getLogger("stripe").debug("body=private@example.test")
    logging.getLogger("uvicorn.access").info('%s - "%s %s HTTP/%s" %d', "192.0.2.1", "GET",
                                            "/absent/private@example.test?q=private", "1.1", 404)
    output = capsys.readouterr().out.strip()
    assert "private" not in output and "192.0.2.1" not in output
    entry = json.loads(output)
    assert (entry["method"], entry["status"]) == ("GET", 404)


def test_extra_fields_are_added_and_the_exception_type_is_named(capsys) -> None:
    """What `ping()` relies on: extra={"error": type(exc).__name__} (D-18, I11)."""
    configure_logging("INFO")
    logging.getLogger("app.db.session").warning("readiness ping failed", extra={"error": "OperationalError"})
    entry = json.loads(capsys.readouterr().out.strip())
    assert entry["error"] == "OperationalError"
    assert entry["message"] == "readiness ping failed"


def test_uvicorn_ansi_color_message_is_not_copied_into_the_json(capsys) -> None:
    """uvicorn's DefaultFormatter attaches `color_message`; raw escape sequences
    have no place in a structured log line."""
    configure_logging("INFO")
    logging.getLogger("uvicorn.error").info(
        "Uvicorn running on %s", "http://0.0.0.0:8000", extra={"color_message": "\x1b[1mUvicorn running\x1b[0m"}
    )
    entry = json.loads(capsys.readouterr().out.strip())
    assert "color_message" not in entry
    assert "\x1b" not in json.dumps(entry)
    assert entry["message"] == "Uvicorn running on http://0.0.0.0:8000"
