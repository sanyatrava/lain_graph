"""Разбор почтовых DNS-записей и SPF"""

from __future__ import annotations

import asyncio
import ipaddress
from typing import Any

from .resolver import create_resolver, query_records, resolve_ip_addresses


def parse_spf_record(record: str) -> dict[str, Any]:
    """Разбирает основные SPF-механизмы без рекурсивного раскрытия include"""
    mechanisms: list[dict[str, str]] = []
    for token in record.split():
        if token.lower() == "v=spf1":
            continue

        qualifier = "+"
        value = token
        if token[:1] in ("+", "-", "~", "?"):
            qualifier, value = token[0], token[1:]

        if value == "all":
            mechanisms.append({"type": "all", "qualifier": qualifier})
        elif value.startswith("ip4:") or value.startswith("ip6:"):
            kind, network = value.split(":", 1)
            try:
                normalized = str(ipaddress.ip_network(network, strict=False))
            except ValueError:
                normalized = network
            mechanisms.append({"type": kind, "value": normalized, "qualifier": qualifier})
        elif value.startswith("include:"):
            mechanisms.append({
                "type": "include",
                "value": value.split(":", 1)[1].rstrip("."),
                "qualifier": qualifier,
            })
        elif value.startswith("redirect="):
            mechanisms.append({
                "type": "redirect",
                "value": value.split("=", 1)[1].rstrip("."),
                "qualifier": qualifier,
            })
        elif value.startswith("exists:"):
            mechanisms.append({
                "type": "exists",
                "value": value.split(":", 1)[1].rstrip("."),
                "qualifier": qualifier,
            })
        elif value in ("a", "mx") or value.startswith(("a:", "a/", "mx:", "mx/")):
            mechanisms.append({"type": value.split(":", 1)[0].split("/", 1)[0],
                               "value": value, "qualifier": qualifier})
        elif value.startswith("ptr"):
            mechanisms.append({"type": "ptr", "value": value, "qualifier": qualifier})

    return {"raw": record, "mechanisms": mechanisms}


async def discover_mail(domain: str) -> dict[str, Any]:
    resolver = create_resolver()

    errors: dict[str, str] = {}
    results = await asyncio.gather(
        query_records(domain, "MX", resolver),
        query_records(domain, "TXT", resolver),
        return_exceptions=True,
    )
    records = {}
    for record_type, result in zip(("MX", "TXT"), results):
        if isinstance(result, asyncio.CancelledError):
            raise result
        if isinstance(result, Exception):
            errors[record_type] = f"{type(result).__name__}: {result}"
            records[record_type] = []
        else:
            records[record_type] = result

    mx_raw = records["MX"]
    txt_raw = records["TXT"]

    mx_records = []
    for value in mx_raw:
        # dnspython to_text обычно возвращает "10 mail.example.com"
        parts = value.split()
        if len(parts) >= 2:
            host = parts[-1].rstrip(".")
            # Null MX означает, что домен не принимает почту
            if not host:
                continue
            ips = await resolve_ip_addresses(host, resolver, errors)
            mx_records.append({
                "host": host,
                "preference": int(parts[0]) if parts[0].isdigit() else None,
                "ips": ips,
            })

    spf_records = []
    for value in txt_raw:
        if "v=spf1" in value.lower():
            spf_records.append(parse_spf_record(value))

    return {
        "mx": mx_records,
        "spf": spf_records,
        "txt": txt_raw,
        "errors": errors,
    }
