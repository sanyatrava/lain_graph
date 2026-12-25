"""Сценарий DNS discovery: запускает сборщики и возвращает прежний graph response."""

from __future__ import annotations

import asyncio
import ipaddress
import time
from datetime import datetime
from typing import Any

from rich.console import Console

from services.graph import GraphBuilder
from services.repository.uow import UnitOfWork

from .crtsh import discover_subdomains
from .dns_records import discover_dns
from .graph import build_dns_graph
from .mail import discover_mail

console = Console()

def _collect_ips(*payloads: dict[str, Any]) -> list[str]:
    """Собирает только одиночные IP-адреса"""
    ips: set[str] = set()

    def add(value: str) -> None:
        try:
            ips.add(str(ipaddress.ip_address(value)))
        except ValueError:
            return

    for payload in payloads:
        for record_type in ("A", "AAAA"):
            for value in payload.get("records", {}).get(record_type, []):
                add(value)

        for key in ("nameservers", "mx"):
            for item in payload.get(key, []):
                for value in item.get("ips", []):
                    add(value)

        for item in payload.get("resolved", []):
            for value in item.get("ips", []):
                add(value)

    return sorted(ips)


async def _enrich_with_http_probe(
    graph: GraphBuilder,
    domain: str,
    subdomain_data: dict[str, Any],
) -> dict[str, Any]:
    """Проверяет доступность valid-поддоменов и проставляет им group: subdomain / redirect / dev."""
    t_start = time.perf_counter()

    valid_records = [
        r for r in subdomain_data.get("resolved", [])
        if r.get("domain") != domain and r.get("certificate_status") == "valid"
    ]
    if not valid_records:
        return {"ok": True, "message": "Нет валидных поддоменов для проверки", "ms": 0}

    try:
        from .http_probe import probe_subdomains

        domains_to_check = [r["domain"] for r in valid_records]
        probe_map = await asyncio.wait_for(probe_subdomains(domains_to_check), timeout=25)

        for record in valid_records:
            sub = record["domain"]
            info = probe_map.get(sub, {})
            ips_str = ", ".join(record.get("ips", []))
            status = info.get("status")

            # 1. Редиректы (301, 302, 307, 308) -> группа "redirect"
            if status == "redirect":
                target_url = info.get("redirect_to", "")
                graph.update_node(
                    sub,
                    group="redirect",
                    title=f"Редирект ({info.get('code')}) → {target_url}. IP: {ips_str}",
                    details={
                        "http_status": "redirect",
                        "http_code": info.get("code"),
                        "redirect_to": target_url,
                    },
                )

            # 2. Публичные активные сервисы (200 OK) -> группа "subdomain"
            elif info.get("access") == "public":
                page_title = f" — {info['title']}" if info.get("title") else ""
                graph.update_node(
                    sub,
                    group="subdomain",
                    title=f"Активный сервис ({info.get('code')}){page_title}. IP: {ips_str}",
                    details={
                        "http_status": status,
                        "http_code": info.get("code"),
                        "page_title": info.get("title"),
                    },
                )

            # Закрытые / таймауты / TLS EOF / 401 / 403 -> группа "dev"
            else:
                reason = f"{status} ({info.get('code')})" if info else "closed"
                graph.update_node(
                    sub,
                    group="dev",
                    title=f"Закрытый контур / для разработчиков [{reason}]. IP: {ips_str}",
                    details={
                        "http_status": status,
                        "http_code": info.get("code"),
                    },
                )

        return {
            "ok": True,
            "message": None,
            "ms": int((time.perf_counter() - t_start) * 1000),
        }
    except TimeoutError:
        return {"ok": False, "message": "таймаут 25 с", "ms": 25000}
    except Exception as exc:
        return {"ok": False, "message": f"{type(exc).__name__}: {exc}", "ms": 0}





def _build_meta(
    dns_data: dict[str, Any],
    subdomain_data: dict[str, Any],
    errors: dict[str, str],
    ripe_status: dict[str, Any],
    graph: Any,
    ips: set[str] | list[str],
    t0: float,
    probe_http: dict[str, Any],
    investigation_id: int,
    run_id: int,
) -> dict[str, Any]:
    dns_errors = dns_data.get("errors", {})
    
    sources = {
        "dns": {
            "ok": not bool(dns_errors),
            "message": "; ".join(dns_errors.values()) or None,
            "ms": int((time.perf_counter() - t0) * 1000),
        },
        "mail": {
            "ok": "mail" not in errors,
            "message": errors.get("mail"),
            "ms": int((time.perf_counter() - t0) * 1000),
        },
        "crt.sh": subdomain_data.get(
            "source",
            {
                "ok": "crt.sh" not in errors,
                "message": errors.get("crt.sh"),
                "ms": int((time.perf_counter() - t0) * 1000),
            },
        ),
        "probe_http": probe_http,
        "ripestat": ripe_status,

    }

    return {
        "sources": sources,
        "counts": {
            "entities": len(graph.nodes),
            "relationships": len(graph.links),
            "ips": len(ips),
        },
    }




async def _enrich_with_ripe(graph, ips: list[str]) -> dict[str, Any]:
    """Адаптер к существующему ip_info.py; графовая логика остаётся здесь"""
    if not ips:
        return {"ok": True, "message": "Нет IP для обогащения", "ms": 0}

    try:

        from .ip_info import build_ip_graph, enrich_ips

        data = await asyncio.wait_for(enrich_ips(ips), timeout=30)
        console.print(data)
        build_ip_graph(data, graph.add_node, graph.add_link, graph.update_node)

        errors = data.get("errors") or []
        return {
            "ok": not bool(errors),
            "message": f"{len(errors)} из {data.get('calls', 0)} запросов не удались" if errors else None,
            "ms": data.get("ms", "Не удалось посчитать (enrich)"),
        }
    except TimeoutError:
        return {"ok": False, "message": "таймаут 30 с", "ms": 0}
    except Exception as exc:
        return {"ok": False, "message": f"{type(exc).__name__}: {exc}", "ms": 0}


async def investigate_domain(domain: str) -> dict[str, Any]:
    domain = domain.strip().lower().rstrip(".")
    if not domain:
        raise ValueError("domain не должен быть пустым")
    t0 = time.perf_counter()

    # Независимые сборщики выполняются параллельно
    # тут мы получаем информацию по расследованию
    results = await asyncio.gather(
        discover_dns(domain),
        discover_mail(domain),
        discover_subdomains(domain),
        return_exceptions=True,
    )

    started_at = datetime.utcnow()
    
    # здесь распарсиваем результаты
    dns_data, mail_data, subdomain_data = results
    errors: dict[str, str] = {}

    
    # проверяем на ошибки
    if isinstance(dns_data, Exception):
        errors["dns"] = f"{type(dns_data).__name__}: {dns_data}"
        dns_data = {"domain": domain, "records": {}, "nameservers": [], "errors": errors}

    if isinstance(mail_data, Exception):
        errors["mail"] = f"{type(mail_data).__name__}: {mail_data}"
        mail_data = {"mx": [], "spf": [], "txt": []}

    if isinstance(subdomain_data, Exception):
        errors["crt.sh"] = f"{type(subdomain_data).__name__}: {subdomain_data}"
        subdomain_data = {
            "resolved": [], "unresolved": [],
            "source": {"ok": False, "message": errors["crt.sh"], "ms": 0},
        }

    
    # строим базовый граф 
    
    
    graph = build_dns_graph(domain, dns_data, mail_data, subdomain_data, )
    
    # 'w' — режим перезаписи (если файла нет, он создастся; если есть — очистится)
    # with open('example.txt', 'w', encoding='utf-8') as file:
    #     file.write(f"{graph.nodes}\n")
    #     file.write(f"{graph.links}")

    
    # дополняем граф инфой из ripestat
    ips = [node["id"] for node in graph.nodes if node.get("group") == "ip"]
    ripe_status, probe_status = await asyncio.gather(
        _enrich_with_ripe(graph, ips),
        _enrich_with_http_probe(graph, domain, subdomain_data),
    )

    

    try:
        async with UnitOfWork() as uow:
            
            mapping = await uow.entity.insert_nodes(graph.nodes)
            console.print(mapping)
            console.print(domain)
            root_entity_id = mapping[domain]
            console.print(root_entity_id)

            investigation_id = await uow.investigation.create(root_entity_id=root_entity_id)
            console.print(investigation_id)
            
            
            await uow.investigation.clear_investigation_graph(investigation_id)
            
            await uow.investigation.attach_entities(
                investigation_id=investigation_id,
                entity_ids=list(mapping.values()),
                root_entity_id=root_entity_id,
            )

            run_id = await uow.discovery.create_run(
                investigation_id=investigation_id,
                started_at=started_at,
            )
            console.print(run_id)
            
            
            meta = _build_meta(
                dns_data=dns_data,
                subdomain_data=subdomain_data,
                errors=errors,
                ripe_status=ripe_status,
                graph=graph,
                ips=ips,
                t0=t0,
                probe_http=probe_status,
                investigation_id=investigation_id,
                run_id=run_id,
            )
            
            await uow.discovery.insert_source_results(
                run_id=run_id,
                sources_meta=meta["sources"],
            )

            await uow.relationships.insert_links(graph.links, mapping, investigation_id)
            

            
            await uow.commit()
            
        meta["investigation_id"] = investigation_id
        meta["run_id"] = run_id
        
    except Exception:
        console.print_exception()
        raise
        
        
    return {
            "nodes": graph.nodes,
            "links": graph.links,
            "meta": meta
    }




# Совместимость со старым названием функции.
async def dns_discover_graph(domain: str) -> dict[str, Any]:
    graph = await investigate_domain(domain)
    console.print(graph)
    return graph


# Отдельный публичный сборщик DNS, если понадобится без графа.
__all__ = ["discover_dns", "dns_discover_graph", "investigate_domain"]
