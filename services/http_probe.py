import asyncio
import ipaddress
import socket
import ssl
from typing import Any
from urllib.parse import urljoin
from urllib.parse import urlparse

import httpx
from bs4 import BeautifulSoup

MAX_RESPONSE_BYTES = 1_000_000
REQUEST_TIMEOUT = 5.0


def _normalize_host(host: str | None) -> str:
    return (host or "").lower().removeprefix("www.")


def _extract_title(html: str) -> str | None:
    if not html:
        return None
    soup = BeautifulSoup(html, "html.parser")
    if soup.title and soup.title.string:
        return soup.title.string.strip()[:120]
    return None


def _is_public_address(value: str) -> bool:
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    return address.is_global and not address.is_multicast


async def _public_dns_addresses(host: str) -> list[str]:
    """Проверяет DNS до HTTP-запроса и отбрасывает loopback/private/link-local адреса"""
    try:
        rows = await asyncio.to_thread(socket.getaddrinfo, host, 443, type=socket.SOCK_STREAM)
    except OSError:
        return []
    addresses = sorted({row[4][0] for row in rows if row[4]})
    return [address for address in addresses if _is_public_address(address)]


async def _read_limited(response: httpx.Response) -> str:
    chunks: list[bytes] = []
    size = 0
    async for chunk in response.aiter_bytes():
        remaining = MAX_RESPONSE_BYTES - size
        if remaining <= 0:
            break
        chunks.append(chunk[:remaining])
        size += len(chunks[-1])
        if size >= MAX_RESPONSE_BYTES:
            break
    return b"".join(chunks).decode(response.encoding or "utf-8", errors="replace")


async def _check_single_url(url: str, domain: str, session: httpx.AsyncClient, sem: asyncio.Semaphore) -> dict[str, Any]:
    headers = {"User-Agent": "Nodin/0.9 security-research"}
    async with sem:
        try:
            parsed = urlparse(url)
            addresses = await _public_dns_addresses(parsed.hostname or domain)
            if not addresses:
                return {"domain": domain, "access": "internal", "group": "unreachable", "status": "blocked_address", "code": "PrivateOrUnresolvedAddress"}

            async with session.stream("GET", url, headers=headers, timeout=REQUEST_TIMEOUT) as resp:
                code = resp.status_code
                final_url = str(resp.url)
                final_host = _normalize_host(resp.url.host)
                orig_host = _normalize_host(domain)

                if 300 <= code < 400:
                    target = urljoin(url, resp.headers.get("location", ""))
                    target_host = _normalize_host(urlparse(target).hostname)
                    return {"domain": domain, "access": "public" if target_host == orig_host else "internal", "group": "redirect", "status": "redirect", "code": code, "redirect_to": target}

                if code in (401, 403):
                    return {"domain": domain, "access": "internal", "group": "restricted", "status": "restricted", "code": code}

                if 200 <= code < 300:
                    body = await _read_limited(resp)
                    return {"domain": domain, "access": "public", "group": "subdomain", "status": "active", "code": code, "final_url": final_url if final_host != orig_host else None, "title": _extract_title(body)}

                return {"domain": domain, "access": "internal", "group": "http_error", "status": "http_error", "code": code}

        except (httpx.ConnectTimeout, httpx.ReadTimeout):
            return {"domain": domain, "access": "internal", "group": "unreachable", "status": "timeout", "code": "Timeout"}
        except httpx.ConnectError as exc:
            text = str(exc)
            if "SSL" in text or "EOF" in text or isinstance(exc.__cause__, ssl.SSLError):
                return {"domain": domain, "access": "internal", "group": "tls_error", "status": "tls_rejected", "code": "SSLError"}
            return {"domain": domain, "access": "internal", "group": "unreachable", "status": "unreachable", "code": "ConnectError"}
        except httpx.HTTPError as exc:
            return {"domain": domain, "access": "internal", "group": "http_error", "status": "http_error", "code": type(exc).__name__}


async def probe_subdomains(domains: list[str], concurrency: int = 40) -> dict[str, dict[str, Any]]:
    """Проверяет HTTPS без перехода по редиректам и использует HTTP только как fallback"""
    if not domains:
        return {}

    sem = asyncio.Semaphore(concurrency)
    results_map: dict[str, dict[str, Any]] = {}
    async with httpx.AsyncClient(follow_redirects=False, verify=True) as session:
        https_res = await asyncio.gather(*[_check_single_url(f"https://{domain}", domain, session, sem) for domain in domains])
        need_http: list[str] = []
        for result in https_res:
            results_map[result["domain"]] = result
            if result["status"] in {"unreachable", "timeout", "tls_rejected"}:
                need_http.append(result["domain"])

        if need_http:
            http_res = await asyncio.gather(*[_check_single_url(f"http://{domain}", domain, session, sem) for domain in need_http])
            for result in http_res:
                if result["access"] == "public" or results_map[result["domain"]]["status"] == "tls_rejected":
                    results_map[result["domain"]] = result

    return results_map
