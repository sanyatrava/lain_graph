import asyncio
import ssl
from typing import Any

import httpx
from bs4 import BeautifulSoup


from urllib.parse import urlparse


def _normalize_host(host: str) -> str:
    return host.lower().removeprefix("www.")


def _extract_title(html: str) -> str | None:
    if not html:
        return None
    soup = BeautifulSoup(html, "html.parser")
    if soup.title and soup.title.string:
        return soup.title.string.strip()[:120]
    return None


async def _check_single_url(
    url: str,
    domain: str,
    session: httpx.AsyncClient,
    sem: asyncio.Semaphore,
) -> dict[str, Any]:
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    }
    async with sem:
        try:
            resp = await session.get(url, headers=headers, timeout=5.0)
            code = resp.status_code
            final_url = str(resp.url)
            final_host = _normalize_host(resp.url.host)
            orig_host = _normalize_host(domain)

            had_redirects = len(resp.history) > 0
            first_redirect_code = resp.history[0].status_code if had_redirects else code

            if had_redirects and final_host != orig_host:
                return {
                    "domain": domain,
                    "access": "public",
                    "status": "redirect",
                    "code": first_redirect_code,
                    "redirect_to": final_url,
                }

            # Если остались на том же домене 
            if code in (401, 403):
                return {
                    "domain": domain,
                    "access": "internal",
                    "status": "restricted",
                    "code": code,
                    "title": _extract_title(resp.text),
                }

            if 200 <= code < 300:
                return {
                    "domain": domain,
                    "access": "public",
                    "status": "active",
                    "code": code,
                    "final_url": final_url if had_redirects else None,
                    "title": _extract_title(resp.text),
                }

            return {
                "domain": domain,
                "access": "internal",
                "status": "http_error",
                "code": code,
            }

        except httpx.TooManyRedirects:
            return {
                "domain": domain,
                "access": "internal",
                "status": "http_error",
                "code": "TooManyRedirects",
            }


        except (httpx.ConnectTimeout, httpx.ReadTimeout):
            # Сервер принял TCP или висит за корпоративным файрволом
            return {
                "domain": domain,
                "access": "internal",
                "status": "timeout",
                "code": "Timeout",
            }

        except httpx.ConnectError as e:
            err_text = str(e)
            if "SSL" in err_text or "EOF" in err_text or isinstance(e.__cause__, ssl.SSLError):
                # Разрыв TLS / mTLS / блокировка по SNI
                return {
                    "domain": domain,
                    "access": "internal",
                    "status": "tls_rejected",
                    "code": "SSLError",
                }
            return {
                "domain": domain,
                "access": "internal",
                "status": "unreachable",
                "code": "ConnectError",
            }

        except httpx.HTTPError as e:
            return {
                "domain": domain,
                "access": "internal",
                "status": "http_error",
                "code": type(e).__name__,
            }


async def probe_subdomains(domains: list[str], concurrency: int = 40) -> dict[str, dict[str, Any]]:
    """
    Проверяет доступность поддоменов по HTTPS (с фоллбэком на HTTP).
    Возвращает словарь {domain: {"access": "public" | "internal", ...}}.
    """
    if not domains:
        return {}

    sem = asyncio.Semaphore(concurrency)
    results_map: dict[str, dict[str, Any]] = {}

    async with httpx.AsyncClient(follow_redirects=True, max_redirects=5, verify=False) as session:
        # 1. Проверяем все по HTTPS
        https_tasks = [_check_single_url(f"https://{d}", d, session, sem) for d in domains]
        https_res = await asyncio.gather(*https_tasks, return_exceptions=True)

        need_http = []
        for res in https_res:
            if not isinstance(res, dict):
                continue
            dom = res["domain"]
            results_map[dom] = res
            # Если HTTPS не ответил, то пробуем обычный HTTP
            if res["status"] in ("unreachable", "timeout"):
                need_http.append(dom)

        # 2. Фоллбэк на HTTP для тех, кто не ответил по HTTPS
        if need_http:
            http_tasks = [_check_single_url(f"http://{d}", d, session, sem) for d in need_http]
            http_res = await asyncio.gather(*http_tasks, return_exceptions=True)
            for res in http_res:
                if isinstance(res, dict) and res["access"] == "public":
                    results_map[res["domain"]] = res

    return results_map
