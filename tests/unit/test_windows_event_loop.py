"""Decision D-18: async database code must be Windows-safe.

Both bugs behind this file came from owner-pasted real output on Windows 11 /
Python 3.12.16 (psycopg 3.3.9) and cannot reproduce in the Linux sandbox:

    psycopg.InterfaceError: Psycopg cannot use the 'ProactorEventLoop' to run in
    async mode.
    ModuleNotFoundError: No module named 'app'   (python scripts\\seed_plans.py)

So the win32 branch is exercised two ways: by faking `sys.platform` (which runs
everywhere, because `asyncio.SelectorEventLoop` exists on all platforms) and by
tests that only run on Windows itself.
"""

from __future__ import annotations

import asyncio
import inspect
import sys
from pathlib import Path

import pytest

from app.db.event_loop import run_async, selector_loop_factory

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def fake_win32(monkeypatch) -> None:
    monkeypatch.setattr(sys, "platform", "win32")


async def _running_loop_class():
    return type(asyncio.get_running_loop())


def test_off_windows_no_loop_factory_is_forced() -> None:
    if sys.platform == "win32":
        pytest.skip("asserts the non-Windows branch")
    assert selector_loop_factory() is None, "off Windows the platform default must stay"


def test_off_windows_run_async_still_runs_the_coroutine() -> None:
    if sys.platform == "win32":
        pytest.skip("asserts the non-Windows branch")
    # On Linux/macOS the default loop already is a SelectorEventLoop.
    assert run_async(_running_loop_class()) is asyncio.SelectorEventLoop


def test_on_win32_the_factory_is_the_selector_loop(fake_win32) -> None:
    assert selector_loop_factory() is asyncio.SelectorEventLoop


def test_on_win32_run_async_uses_the_selector_loop(fake_win32) -> None:
    assert run_async(_running_loop_class()) is asyncio.SelectorEventLoop


async def test_the_loop_pytest_asyncio_gives_us_is_a_selector_loop() -> None:
    """Proves tests/conftest.py's `pytest_asyncio_loop_factories` hook took
    effect. On Windows this is the assertion that would fail on a Proactor loop,
    i.e. the one that would break every future async database test."""
    assert isinstance(asyncio.get_running_loop(), asyncio.SelectorEventLoop)


def test_no_bare_asyncio_run_is_left_in_the_project() -> None:
    """`asyncio.run()` on Windows uses the Proactor loop, so every entry point
    must go through app.db.event_loop.run_async instead."""
    offenders = []
    for directory in ("app", "scripts", "migrations"):
        for path in sorted((ROOT / directory).rglob("*.py")):
            if path.name == "event_loop.py":
                continue  # its docstring quotes asyncio.run as the thing to avoid
            if "asyncio.run(" in path.read_text(encoding="utf-8"):
                offenders.append(str(path.relative_to(ROOT)))
    assert offenders == []


def test_seed_script_adds_the_project_root_to_sys_path_before_importing_app() -> None:
    """`python scripts\\seed_plans.py` puts *scripts/* on sys.path[0], not the
    project root, so the script has to add it itself."""
    source = (ROOT / "scripts" / "seed_plans.py").read_text(encoding="utf-8")
    assert "Path(__file__).resolve().parents[1]" in source
    assert source.index("sys.path.insert") < source.index("from app.core.config import Settings")


def test_uvicorn_can_be_told_to_use_the_selector_loop() -> None:
    """The run command in CLAUDE.md section 8 depends on this: `--loop` is a free
    import string (uvicorn/config.py `get_loop_factory`), not a fixed choice."""
    from uvicorn.config import Config

    factory = Config("app.main:app", loop="asyncio:SelectorEventLoop").get_loop_factory()
    assert factory is asyncio.SelectorEventLoop


def test_uvicorn_uses_the_selector_loop_when_it_spawns_a_subprocess() -> None:
    """`--reload` and `--workers` set `use_subprocess`, which flips uvicorn's
    Windows default to the selector loop (uvicorn/config.py line 383)."""
    from uvicorn.loops.asyncio import asyncio_loop_factory

    assert asyncio_loop_factory(use_subprocess=True) is asyncio.SelectorEventLoop


def test_uvicorn_still_defaults_to_the_proactor_loop_on_windows() -> None:
    """Canary read from the installed uvicorn 0.55.0 source. This is *why* the
    documented run command pins `--loop`: uvicorn passes its own loop factory to
    asyncio.run, so no policy set inside this project can reach it. If uvicorn
    changes this, the test fails and D-18 gets re-checked."""
    import uvicorn.loops.asyncio as uvicorn_asyncio_loops

    source = Path(inspect.getfile(uvicorn_asyncio_loops)).read_text(encoding="utf-8")
    assert 'sys.platform == "win32" and not use_subprocess' in source
    assert "return asyncio.ProactorEventLoop" in source


@pytest.mark.skipif(sys.platform != "win32", reason="Windows-only loop classes")
def test_on_windows_the_helper_selects_a_loop_psycopg_can_use() -> None:
    """Owner-run. The direct assertion behind D-18: the loop our helper picks on
    Windows is the selector loop, not the Proactor loop psycopg rejects."""
    factory = selector_loop_factory()
    assert factory is asyncio.SelectorEventLoop
    assert factory is not asyncio.ProactorEventLoop
    loop = factory()
    try:
        assert isinstance(loop, asyncio.SelectorEventLoop)
        assert not isinstance(loop, asyncio.ProactorEventLoop)
    finally:
        loop.close()
