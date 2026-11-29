"""HTTP opener for token-bearing edge requests (config sync, ingest push, meter polling).

urllib copies every request header, ``Authorization`` included, to the redirect target whatever
its host or scheme. The edge endpoints are fixed URLs, so a redirect is unusual; when one
happens the credential must not follow it to another origin or over clear text.
"""

from __future__ import annotations

import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlsplit

_DEFAULT_PORTS = {"http": 80, "https": 443}


def _origin(url: str) -> tuple[str, str, int | None]:
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    return scheme, (parts.hostname or "").lower(), parts.port or _DEFAULT_PORTS.get(scheme)


class CredentialSafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Drops ``Authorization`` on cross-origin redirects; refuses https -> http when it is set."""

    def redirect_request(
        self, req: urllib.request.Request, fp: Any, code: int, msg: str, headers: Any, newurl: str
    ) -> urllib.request.Request | None:
        new_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_req is None or not req.has_header("Authorization"):
            return new_req
        old_origin, new_origin = _origin(req.full_url), _origin(new_req.full_url)
        if old_origin[0] == "https" and new_origin[0] != "https":
            raise urllib.error.HTTPError(
                req.full_url,
                code,
                f"Refusing to follow a redirect from HTTPS to {new_origin[0]!r} with credentials",
                headers,
                fp,
            )
        if old_origin != new_origin:
            new_req.remove_header("Authorization")
        return new_req


_OPENER = urllib.request.build_opener(CredentialSafeRedirectHandler)


def safe_urlopen(req: urllib.request.Request, timeout: float) -> Any:
    """``urllib.request.urlopen`` with the credential-safe redirect policy."""
    return _OPENER.open(req, timeout=timeout)
