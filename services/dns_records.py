"""Сбор основных DNS-записей корневого домена"""

from __future__ import annotations

import asyncio
from typing import Any

from .resolver import create_resolver, query_records, resolve_ip_addresses


async def discover_dns(domain: str) -> dict[str, Any]:
    resolver = create_resolver()

    record_types = ("A", "AAAA", "CNAME", "NS", "TXT", "CAA", "SOA", "MX")
    raw_results = await asyncio.gather(
        *(query_records(domain, record_type, resolver) for record_type in record_types),
        return_exceptions=True,
    )

    records: dict[str, list[str]] = {}
    errors: dict[str, str] = {}

    for record_type, result in zip(record_types, raw_results):
        if isinstance(result, asyncio.CancelledError):
            raise result
        if isinstance(result, Exception):
            records[record_type] = []
            errors[record_type] = f"{type(result).__name__}: {result}"
        else:
            records[record_type] = result

    # Для NS строим отдельные IP-зависимости
    ns_hosts = records.get("NS", [])
    ns_data = []
    for ns_host in ns_hosts:
        ns_data.append({
            "host": ns_host,
            "ips": await resolve_ip_addresses(ns_host, resolver, errors),
        })

    return {
        "domain": domain,
        "records": records,
        "nameservers": ns_data,
        "errors": errors,
    }
