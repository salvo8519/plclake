"""Shared pytest fixtures."""

from collections.abc import Iterator

import pytest


@pytest.fixture(autouse=True)
def _close_opcua_sessions() -> Iterator[None]:
    """The OPC UA driver keeps one session per connection open between polls (issue #38).

    Close them after every test, so a session opened against one test server never reaches
    the next test.
    """
    yield
    from edge_gateway.drivers import close_opcua_sessions

    close_opcua_sessions()
