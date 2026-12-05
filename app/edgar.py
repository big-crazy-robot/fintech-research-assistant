"""Download a filing from SEC EDGAR, once; later runs use the file on disk."""

from pathlib import Path

import httpx

from app.models import Filing

MIN_FILING_BYTES = 100_000  # a real annual report is megabytes; the SEC's refusal page is a few KB


class DownloadError(RuntimeError):
    pass


def raw_path(filing: Filing, raw_dir: Path) -> Path:
    return raw_dir / f"{filing.doc_id}.htm"


def ensure_downloaded(filing: Filing, raw_dir: Path, user_agent: str) -> Path:
    path = raw_path(filing, raw_dir)
    if path.exists():
        return path
    if not user_agent.strip():
        raise DownloadError(
            f"{path.name} is not in {raw_dir} and SEC_USER_AGENT is not set. The SEC only serves "
            'automated clients that declare a contact: set SEC_USER_AGENT="Your Name you@example.com".'
        )
    response = httpx.get(filing.url, headers={"User-Agent": user_agent}, timeout=120, follow_redirects=True)
    if response.status_code != 200 or len(response.content) < MIN_FILING_BYTES:
        raise DownloadError(
            f"The SEC did not return {filing.label} (HTTP {response.status_code}, "
            f"{len(response.content)} bytes). Check that SEC_USER_AGENT holds a name and an email."
        )
    raw_dir.mkdir(parents=True, exist_ok=True)
    path.write_bytes(response.content)
    return path
