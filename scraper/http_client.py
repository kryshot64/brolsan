"""Resilient HTTP client with robots.txt support, timeouts, retries, polite rate-limiting, and disk cache."""

from __future__ import annotations

import hashlib
import json
import logging
import time
from pathlib import Path
from typing import Dict, Optional, Set, Tuple, Union
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import requests

logger = logging.getLogger(__name__)

DEFAULT_USER_AGENT = (
    "BrolsanDebateStatsBot/1.0 (+offline static profile generator; polite crawl)"
)


class CachedHttpClient:
    """Wrapper around requests.Session with robots.txt respect, retries, rate-limiting, and disk cache."""

    def __init__(
        self,
        cache_dir: Optional[Path] = None,
        use_cache: bool = True,
        delay: float = 0.15,
        host_delays: Optional[Dict[str, float]] = None,
        timeout: Union[float, Tuple[float, float]] = 15.0,
        max_retries: int = 2,
        respect_robots: bool = True,
        fast_fail_dead_hosts: bool = False,
    ) -> None:
        self.cache_dir = cache_dir or Path("scraper/.cache")
        self.use_cache = use_cache
        self.delay = max(0.0, delay)
        self.host_delays: Dict[str, float] = {
            host.lower(): max(0.0, d) for host, d in (host_delays or {}).items()
        }
        self.timeout = timeout
        self.max_retries = max_retries
        self.respect_robots = respect_robots
        self.fast_fail_dead_hosts = fast_fail_dead_hosts
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": DEFAULT_USER_AGENT})
        self._last_live_request_by_host: Dict[str, float] = {}
        self._robots_by_origin: Dict[str, Optional[RobotFileParser]] = {}
        self._dead_hosts: Set[str] = set()
        self.live_requests: int = 0
        self.cache_hits: int = 0

        if self.use_cache:
            self.cache_dir.mkdir(parents=True, exist_ok=True)

    def _cache_path(self, cache_key: str) -> Path:
        digest = hashlib.sha256(cache_key.encode("utf-8")).hexdigest()
        # Two-char prefix bucket keeps directory sizes manageable for thousands of pages
        return self.cache_dir / digest[:2] / f"{digest}.json"

    def has_cache(self, cache_key: str) -> bool:
        """Return True if cache_key is present on disk and caching is enabled."""
        if not self.use_cache:
            return False
        return self._cache_path(cache_key).is_file()

    def _read_cache(self, cache_key: str) -> Optional[str]:
        path = self._cache_path(cache_key)
        if not path.is_file():
            return None
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            self.cache_hits += 1
            return payload.get("text")
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("Failed to read cache %s: %s", path, exc)
            return None

    def _write_cache(self, cache_key: str, url: str, text: str) -> None:
        path = self._cache_path(cache_key)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            payload = {"url": url, "cache_key": cache_key, "text": text}
            path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        except OSError as exc:
            logger.warning("Failed to write cache %s: %s", path, exc)

    def _get_robots(self, url: str) -> Optional[RobotFileParser]:
        parsed = urlparse(url)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin in self._robots_by_origin:
            return self._robots_by_origin[origin]

        robots_url = f"{origin}/robots.txt"
        robots_text: Optional[str] = None
        if self.use_cache:
            robots_text = self._read_cache(f"robots::{robots_url}")

        if robots_text is None:
            host = (parsed.hostname or "").lower()
            if self.fast_fail_dead_hosts and host in self._dead_hosts:
                self._robots_by_origin[origin] = None
                return None
            robots_timeout = (
                (min(self.timeout[0], 5.0), min(self.timeout[1], 8.0))
                if isinstance(self.timeout, tuple)
                else min(self.timeout, 8.0)
            )
            try:
                resp = self.session.get(robots_url, timeout=robots_timeout)
                if resp.status_code == 200:
                    robots_text = resp.text
                    if self.use_cache:
                        self._write_cache(f"robots::{robots_url}", robots_url, robots_text)
                else:
                    self._robots_by_origin[origin] = None
                    return None
            except requests.RequestException as exc:
                if self.fast_fail_dead_hosts and isinstance(
                    exc, (requests.exceptions.ConnectTimeout, requests.exceptions.ConnectionError)
                ):
                    self._dead_hosts.add(host)
                self._robots_by_origin[origin] = None
                return None

        rp = RobotFileParser()
        rp.parse(robots_text.splitlines())
        self._robots_by_origin[origin] = rp
        return rp

    def _effective_delay(self, url: str, rp: Optional[RobotFileParser]) -> float:
        host = (urlparse(url).hostname or "").lower()
        base = self.host_delays.get(host, self.delay)
        if rp is not None:
            crawl_delay = rp.crawl_delay(DEFAULT_USER_AGENT) or rp.crawl_delay("*")
            if crawl_delay is not None:
                try:
                    base = max(base, float(crawl_delay))
                except (TypeError, ValueError):
                    pass
        return base

    def _polite_wait(self, url: str, delay_sec: float) -> None:
        if delay_sec <= 0.0:
            return
        host = (urlparse(url).hostname or "").lower()
        now = time.monotonic()
        last = self._last_live_request_by_host.get(host, 0.0)
        elapsed = now - last
        if last > 0.0 and elapsed < delay_sec:
            time.sleep(delay_sec - elapsed)
        self._last_live_request_by_host[host] = time.monotonic()

    def get_text(
        self,
        url: str,
        *,
        cache_key: Optional[str] = None,
        skip_cache: bool = False,
    ) -> Optional[str]:
        """Fetch URL text with caching, robots.txt check, retries, and graceful failure."""
        key = cache_key or url
        if self.use_cache and not skip_cache:
            cached = self._read_cache(key)
            if cached is not None:
                return cached

        host = (urlparse(url).hostname or "").lower()
        if self.fast_fail_dead_hosts and host in self._dead_hosts:
            return None

        rp: Optional[RobotFileParser] = None
        if self.respect_robots:
            rp = self._get_robots(url)
            if self.fast_fail_dead_hosts and host in self._dead_hosts:
                return None
            if rp is not None and not rp.can_fetch(DEFAULT_USER_AGENT, url):
                logger.warning("Disallowed by robots.txt for %s — skipping.", url)
                return None

        delay_sec = self._effective_delay(url, rp)

        for attempt in range(self.max_retries + 1):
            self._polite_wait(url, delay_sec)
            try:
                self.live_requests += 1
                resp = self.session.get(url, timeout=self.timeout)
                if resp.status_code == 200:
                    # Force UTF-8 when server omits or mislabels charset on XHTML/JSON
                    if not resp.encoding or resp.encoding.lower() == "iso-8859-1":
                        resp.encoding = resp.apparent_encoding or "utf-8"
                    text = resp.text
                    if self.use_cache and not skip_cache:
                        self._write_cache(key, url, text)
                    return text

                if resp.status_code in (403, 404, 410):
                    logger.warning("HTTP %s for %s — skipping.", resp.status_code, url)
                    return None

                if resp.status_code in (429, 500, 502, 503, 504) and attempt < self.max_retries:
                    backoff = 1.0 * (2**attempt)
                    logger.warning(
                        "HTTP %s for %s (attempt %d/%d) — retrying in %.1fs.",
                        resp.status_code,
                        url,
                        attempt + 1,
                        self.max_retries + 1,
                        backoff,
                    )
                    time.sleep(backoff)
                    continue

                logger.warning("Unexpected HTTP %s for %s — skipping.", resp.status_code, url)
                return None

            except requests.RequestException as exc:
                is_connect_fail = isinstance(
                    exc, (requests.exceptions.ConnectTimeout, requests.exceptions.ConnectionError)
                )
                if self.fast_fail_dead_hosts and is_connect_fail:
                    self._dead_hosts.add(host)
                    logger.warning("Host unreachable (%s) for %s — marking dead for this run.", type(exc).__name__, host)
                    return None
                if attempt < self.max_retries:
                    backoff = 1.0 * (2**attempt)
                    logger.warning(
                        "Network error for %s (%s) — retrying in %.1fs.",
                        url,
                        exc,
                        backoff,
                    )
                    time.sleep(backoff)
                    continue
                logger.warning("Failed to fetch %s after retries: %s", url, exc)
                return None

        return None

    def get_json(
        self,
        url: str,
        *,
        cache_key: Optional[str] = None,
        skip_cache: bool = False,
    ) -> Optional[object]:
        """Fetch and decode JSON from URL with caching and graceful error handling."""
        text = self.get_text(url, cache_key=cache_key, skip_cache=skip_cache)
        if text is None:
            return None
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            logger.warning("Failed to parse JSON from %s: %s", url, exc)
            return None
