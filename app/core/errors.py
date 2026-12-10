"""The error envelope and every exception handler.

Source: docs/ENGINEERING_SPEC.md section 12 (error catalog and body shape),
PRD.md section 9, invariant I11 (never leak secrets, stack traces or SQL).

Body shape, always: {"error": {"code", "message", "request_id"}}
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("app.errors")

# --- catalog (spec section 12) -------------------------------------------------
INVALID_API_KEY = "invalid_api_key"
BILLING_PAST_DUE = "billing_past_due"
BILLING_UNPAID = "billing_unpaid"
NOT_FOUND = "not_found"
EMAIL_TAKEN = "email_taken"
ALREADY_SUBSCRIBED = "already_subscribed"
VALIDATION_ERROR = "validation_error"
IDEMPOTENCY_KEY_REUSE = "idempotency_key_reuse"
QUOTA_CALLS_EXCEEDED = "quota_calls_exceeded"
QUOTA_TOKENS_EXCEEDED = "quota_tokens_exceeded"
RATE_LIMITED = "rate_limited"
INVALID_SIGNATURE = "invalid_signature"
INTERNAL_ERROR = "internal_error"

# Status -> catalog code, for errors raised as plain HTTPException.
STATUS_TO_CODE: dict[int, str] = {
    400: INVALID_SIGNATURE,
    401: INVALID_API_KEY,
    402: BILLING_PAST_DUE,
    404: NOT_FOUND,
    409: EMAIL_TAKEN,
    422: VALIDATION_ERROR,
    429: RATE_LIMITED,
    500: INTERNAL_ERROR,
}

NO_REQUEST_ID = "-"


class AppError(Exception):
    """A domain error that already knows its catalog code and HTTP status.

    Services raise this; routers never build error bodies (I12).
    """

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def envelope(code: str, message: str, request_id: str) -> dict[str, dict[str, str]]:
    """The one and only error body shape."""
    return {"error": {"code": code, "message": message, "request_id": request_id}}


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", NO_REQUEST_ID)


def _json(status_code: int, code: str, message: str, request: Request) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content=envelope(code, message, _request_id(request)),
    )


def register_error_handlers(app: FastAPI) -> None:
    """Attach the four handlers so *every* error uses the envelope."""

    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError) -> JSONResponse:
        return _json(exc.status_code, exc.code, exc.message, request)

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        """422 in the envelope. The client is told *where* the request is wrong,
        never what it contained.

        `exc.errors()` carries an "input" key holding the submitted value, which
        for POST /tenants or POST /api-keys can be a secret. It is dropped from
        both the response and the log line (invariant I11).
        """
        locations = [
            {key: value for key, value in error.items() if key != "input"}
            for error in exc.errors()
        ]
        logger.warning("request validation failed", extra={"errors": locations})
        return _json(422, VALIDATION_ERROR, "Request body or parameters are invalid", request)

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = STATUS_TO_CODE.get(exc.status_code, INTERNAL_ERROR)
        message = exc.detail if isinstance(exc.detail, str) else "Request failed"
        return _json(exc.status_code, code, message, request)

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        # Stack trace goes to the log only; the client gets a bare 500 (I11).
        logger.exception("unhandled error", exc_info=exc)
        return _json(500, INTERNAL_ERROR, "Internal server error", request)
