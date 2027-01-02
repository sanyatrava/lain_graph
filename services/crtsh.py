"""Получение имён из Certificate Transparency через crt.sh"""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any
from rich.console import Console

import httpx

from .config import (
    CRTSH_CONNECT_TIMEOUT,
    CRTSH_MAX_RETRIES,
    CRTSH_TIMEOUT,
)
from .resolver import check_hostnames

console = Console()

def _is_in_scope(name: str, domain: str) -> bool:
    name = name.lower().strip().rstrip(".")
    domain = domain.lower().strip().rstrip(".")
    return name == domain or name.endswith("." + domain)


def parse_crtsh_names(data: list[dict[str, Any]], target_domain: str) -> dict[str, set[str]]:
    """
    Разбирает имена crt.sh
    """
    now = datetime.now(timezone.utc)
    valid_names: set[str] = set()
    expired_names: set[str] = set()

    for item in data:
        raw_names = item.get("name_value") or ""
        not_after_raw = item.get("not_after") or ""

        cert_valid = False
        try:
            not_after = datetime.fromisoformat(not_after_raw.replace("Z", "+00:00"))
            if not_after.tzinfo is None:
                not_after = not_after.replace(tzinfo=timezone.utc)
            cert_valid = now < not_after
        except (TypeError, ValueError):
            pass

        for raw_name in raw_names.splitlines():
            name = raw_name.strip().lower().rstrip(".")
            if name.startswith("*."):
                name = name[2:]
            if not name or not _is_in_scope(name, target_domain):
                continue

            (valid_names if cert_valid else expired_names).add(name)

    return {
        "certificate_valid_names": valid_names,
        "certificate_expired_names": expired_names - valid_names,
    }


async def fetch_crtsh(domain: str) -> tuple[list[dict[str, Any]], int, int, str]:
    """Возвращает сырой JSON, HTTP status, время запроса и ошибку"""
    url = "https://crt.sh/"
    params = {"q": f"%.{domain}", "output": "json"}
    headers = {"User-Agent": "Nodin/1.0", "Accept": "application/json"}
    timeout = httpx.Timeout(CRTSH_TIMEOUT, connect=CRTSH_CONNECT_TIMEOUT)
    start = time.perf_counter()
    status_code = 0
    last_error = ""

    async with httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=True,
        limits=httpx.Limits(max_connections=10, max_keepalive_connections=5),
    ) as client:
        for attempt in range(CRTSH_MAX_RETRIES):
            console.print(f"Попытка №{attempt + 1}")
            try:
                response = await client.get(url, params=params, headers=headers)
                status_code = response.status_code

                if response.status_code == 200:
                    payload = response.json()
                    if not isinstance(payload, list):
                        raise ValueError("crt.sh вернул неожиданный формат JSON")
                    elapsed = int((time.perf_counter() - start) * 1000)
                    return payload, status_code, elapsed, ""

                last_error = f"HTTP {status_code}"
                if status_code not in (429, 500, 502, 503, 504):
                    break

            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_error = type(exc).__name__
            except (ValueError, httpx.HTTPError) as exc:
                last_error = f"{type(exc).__name__}: {exc}"
                break

            if attempt < CRTSH_MAX_RETRIES - 1:
                await asyncio.sleep(min(0.5 * (2 ** attempt), 8))

    elapsed = int((time.perf_counter() - start) * 1000)
    return [], status_code, elapsed, last_error


async def discover_subdomains(domain: str) -> dict[str, Any]:
    """Получает CT-имена и отдельно проверяет их DNS-состояние"""
    data, status_code, request_ms, error = await fetch_crtsh(domain)

    if status_code != 200 or error:
        return {
            "domain": domain,
            "certificate_valid_names": [],
            "certificate_expired_names": [],
            "resolved": [],
            "unresolved": [],
            "source": {"ok": False, "message": error or f"HTTP {status_code}", "ms": request_ms},
        }

    parsed = parse_crtsh_names(data, domain)
    candidates = sorted(
        parsed["certificate_valid_names"] | parsed["certificate_expired_names"]
    )
    checks = await check_hostnames(candidates)

    resolved = []
    unresolved = []
    failed_checks = 0
    for check in checks:
        if check.get("errors"):
            failed_checks += 1
        record = {
            "domain": check["hostname"],
            "dns_status": check["dns_status"],
            "ips": check["addresses"],
            "certificate_status": (
                "valid"
                if check["hostname"] in parsed["certificate_valid_names"]
                else "expired"
            ),
        }
        (resolved if check["addresses"] else unresolved).append(record)

    return {
        "domain": domain,
        "certificate_valid_names": sorted(parsed["certificate_valid_names"]),
        "certificate_expired_names": sorted(parsed["certificate_expired_names"]),
        "resolved": resolved,
        "unresolved": unresolved,
        "source": {
            "ok": failed_checks == 0,
            "message": f"DNS не ответил для {failed_checks} из {len(checks)} поддоменов" if failed_checks else None,
            "ms": request_ms,
            "records": len(data),
        },
    }
