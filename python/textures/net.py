"""What the texture scripts share about their sources: the folder they are
kept in, and a download that is checked before it is kept.

A download goes to <file>.part and is renamed once it is whole, so a
broken one never stands in for the file; urllib raises on an HTTP error,
and check() turns away an answer that is not what was asked for (a server
can answer 200 with an error page).
"""

from __future__ import annotations

import sys
import urllib.request
from pathlib import Path
from typing import Callable, Optional

# The source folder: what the fetch scripts download, and what the
# builds read (--src overrides it). Never committed.
DEFAULT_SRC = Path.home() / ".cache" / "digital-orrery" / "textures-src"

USER_AGENT = "digital-orrery texture build"


def fetch(url: str, out: Path, check: Optional[Callable[[bytes, str], Optional[str]]] = None,
          timeout: float = 120) -> Optional[bytes]:
    """Download url to out. check(data, content type) says why the answer is
    not what was asked for, or None when it is; then nothing is written,
    the reason goes to stderr, and fetch returns None. Otherwise it returns
    the data."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        kind = r.headers.get("Content-Type", "")
        data = r.read()
    why = check(data, kind) if check else None
    if why:
        print(f"{out.name}: {why}", file=sys.stderr)
        return None
    out.parent.mkdir(parents=True, exist_ok=True)
    part = out.with_name(out.name + ".part")
    part.write_bytes(data)
    part.rename(out)
    return data
