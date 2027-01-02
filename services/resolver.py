"""Низкоуровневая работа с DNS"""

from __future__ import annotations

import asyncio
import ipaddress
from typing import Any

import dns.asyncresolver
import dns.resolver

from .config import (
    DNS_CONCURRENCY,
    DNS_LIFETIME,
    DNS_NAMESERVERS,
    DNS_TIMEOUT,
)


def create_resolver() -> dns.asyncresolver.Resolver:
    resolver = dns.asyncresolver.Resolver(configure=False)
    resolver.nameservers = DNS_NAMESERVERS
    resolver.timeout = DNS_TIMEOUT
    resolver.lifetime = DNS_LIFETIME
    return resolver


async def query_records(
    name: str,
    record_type: str,
    resolver: dns.asyncresolver.Resolver | None = None,
) -> list[str]:
    """Возвращает текстовые значения DNS-записи; отсутствие записи = пустой список"""
    resolver = resolver or create_resolver()

    try:
        answer = await resolver.resolve(name, record_type)
        return [record.to_text().rstrip(".") for record in answer]
    except (dns.resolver.NoAnswer, dns.resolver.NXDOMAIN):
        return []


async def resolve_ip_addresses(
    hostname: str,
    resolver: dns.asyncresolver.Resolver | None = None,
    errors: dict[str, str] | None = None,
) -> list[str]:
    """Возвращает уникальные A и AAAA адреса хоста"""
    resolver = resolver or create_resolver()
    results = await asyncio.gather(
        query_records(hostname, "A", resolver),
        query_records(hostname, "AAAA", resolver),
        return_exceptions=True,
    )

    addresses: set[str] = set()
    for record_type, result in zip(("A", "AAAA"), results):
        if isinstance(result, asyncio.CancelledError):
            raise result
        if isinstance(result, Exception):
            if errors is None:
                raise result
            errors[f"{hostname} {record_type}"] = f"{type(result).__name__}: {result}"
            continue
        for value in result:
            try:
                addresses.add(str(ipaddress.ip_address(value)))
            except ValueError:
                continue

    return sorted(addresses)


async def check_hostname(
    hostname: str,
    resolver: dns.asyncresolver.Resolver | None = None,
) -> dict[str, Any]:
    """Проверяет A/AAAA независимо от статуса сертификата"""
    errors: dict[str, str] = {}
    addresses = await resolve_ip_addresses(hostname, resolver, errors)
    return {
        "hostname": hostname,
        "dns_status": "resolved" if addresses else "unresolved",
        "addresses": addresses,
        "errors": errors,
    }


async def check_hostnames(
    hostnames: list[str],
    resolver: dns.asyncresolver.Resolver | None = None,
    concurrency: int = DNS_CONCURRENCY,
) -> list[dict[str, Any]]:
    resolver = resolver or create_resolver()
    semaphore = asyncio.Semaphore(concurrency)

    async def limited(hostname: str) -> dict[str, Any]:
        async with semaphore:
            return await check_hostname(hostname, resolver)

    return await asyncio.gather(*(limited(name) for name in hostnames))
