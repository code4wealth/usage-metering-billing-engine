"""Windows-safe asyncio entry points (decision D-18).

psycopg 3 drives its async sockets through the running event loop's reader /
writer hooks. The Windows `ProactorEventLoop` - Python's default on Windows
since 3.8 - does not implement them for sockets, so every async connection
attempt dies with:

    psycopg.InterfaceError: Psycopg cannot use the 'ProactorEventLoop' to run in
    async mode. Please use a compatible event loop...

(owner-pasted real output: Windows 11, Python 3.12.16, psycopg 3.3.9,
SQLAlchemy 2.0.59 - raised from `alembic upgrade head` and from the async path
of `scripts/seed_plans.py`.)

The fix CPython itself recommends (What's New 3.14: "the asyncio policy system
is deprecated and will be removed in Python 3.16 ... use asyncio.run or
asyncio.Runner with the loop_factory argument") is to pass a loop factory, not
to install a policy:

    asyncio.run(main(), loop_factory=asyncio.SelectorEventLoop)

`asyncio.run` gained `loop_factory` in 3.12 (What's New 3.12, gh-99388) and
`asyncio.Runner` has had it since 3.11, so `run_async` below works on this
project's 3.12 interpreter without touching the deprecated policy API. Off
Windows it changes nothing: the factory is `None` and `asyncio.Runner` builds
the platform default loop.

Two cases this module cannot fix, both handled elsewhere:

* pytest-asyncio 1.5.0 builds its test loops from the policy captured by its
  session-scoped `event_loop_policy` fixture, so `tests/conftest.py` overrides
  that fixture with `windows_event_loop_policy()`.
* uvicorn passes its **own** loop factory to `asyncio.run`
  (`uvicorn/_compat.py`), which overrides any policy. On Windows its default is
  `ProactorEventLoop` unless `--reload`/`--workers` is used, so the run command
  in CLAUDE.md section 8 pins `--loop asyncio:SelectorEventLoop`.
"""

from __future__ import annotations

import asyncio
import sys
from collections.abc import Callable, Coroutine
from typing import Any, TypeVar

_T = TypeVar("_T")

#: What `asyncio.Runner(loop_factory=...)` accepts.
LoopFactory = Callable[[], asyncio.AbstractEventLoop]


def selector_loop_factory() -> LoopFactory | None:
    """`asyncio.SelectorEventLoop` on Windows, `None` (platform default) elsewhere."""
    if sys.platform == "win32":
        return asyncio.SelectorEventLoop
    return None


def run_async(coro: Coroutine[Any, Any, _T]) -> _T:
    """Run a coroutine to completion on a Windows-safe loop.

    Every `asyncio.run(...)` in this project (migrations/env.py,
    scripts/seed_plans.py, later scripts/) goes through here instead, so the
    Windows fix exists in exactly one place.
    """
    with asyncio.Runner(loop_factory=selector_loop_factory()) as runner:
        return runner.run(coro)
