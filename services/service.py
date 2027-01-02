"""Полный сбор и сохранение расследования"""

from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone
from typing import Any

from services.errors import InvestigationNotFound
from services.graph import GraphBuilder
from services.investigation_status import calculate_investigation_status
from services.repository.uow import UnitOfWork

from .crtsh import discover_subdomains
from .dns_records import discover_dns
from .graph import build_dns_graph
from .mail import discover_mail

async def _enrich_with_http_probe(
    graph: GraphBuilder,
    domain: str,
    subdomain_data: dict[str, Any],
) -> dict[str, Any]:
    """Проверяет доступность valid-поддоменов и сохраняет отдельные причины ответа"""
    t_start = time.perf_counter()

    if subdomain_data.get("source", {}).get("ok") is False:
        return {"ok": False, "message": "Не удалось получить полный список поддоменов из crt.sh", "ms": 0}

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

        if any(domain not in probe_map for domain in domains_to_check):
            return {"ok": False, "message": "Не все HTTP-проверки вернули результат", "ms": 0}

        for record in valid_records:
            sub = record["domain"]
            info = probe_map.get(sub, {})
            ips_str = ", ".join(record.get("ips", []))
            status = info.get("status")

            group = info.get("group", "http_error")
            if status == "redirect":
                title = f"Редирект ({info.get('code')}) -> {info.get('redirect_to', '')}. IP: {ips_str}"
            elif group == "subdomain":
                page_title = f" - {info['title']}" if info.get("title") else ""
                title = f"Активный сервис ({info.get('code')}){page_title}. IP: {ips_str}"
            elif group == "restricted":
                title = f"Доступ ограничен ({info.get('code')}). IP: {ips_str}"
            elif group == "tls_error":
                title = f"Ошибка TLS ({info.get('code')}). IP: {ips_str}"
            elif group == "unreachable":
                title = f"Сервис недоступен ({info.get('code')}). IP: {ips_str}"
            else:
                title = f"HTTP-ошибка ({info.get('code')}). IP: {ips_str}"
            graph.update_node(
                sub,
                group=group,
                title=title,
                details={
                    "http_status": status,
                    "http_code": info.get("code"),
                    "redirect_to": info.get("redirect_to"),
                    "page_title": info.get("title"),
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
    mail_data: dict[str, Any],
    subdomain_data: dict[str, Any],
    errors: dict[str, str],
    ripe_status: dict[str, Any],
    graph: GraphBuilder,
    ips: set[str] | list[str],
    t0: float,
    probe_http: dict[str, Any],
) -> dict[str, Any]:
    dns_errors = dns_data.get("errors", {})
    mail_errors = mail_data.get("errors", {})

    sources = {
        "dns": {
            "ok": not bool(dns_errors),
            "message": "; ".join(dns_errors.values()) or None,
            "ms": int((time.perf_counter() - t0) * 1000),
        },
        "mail": {
            "ok": "mail" not in errors and not bool(mail_errors),
            "message": errors.get("mail") or "; ".join(mail_errors.values()) or None,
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
        "investigation_status": calculate_investigation_status(sources),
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
        build_ip_graph(data, graph.add_node, graph.add_link, graph.update_node)

        errors = data.get("errors") or []
        return {
            "ok": not bool(errors),
            "message": f"{len(errors)} из {data.get('calls', 0)} запросов не удались" if errors else None,
            "ms": data.get("ms", 0),
        }
    except TimeoutError:
        return {"ok": False, "message": "таймаут 30 с", "ms": 0}
    except Exception as exc:
        return {"ok": False, "message": f"{type(exc).__name__}: {exc}", "ms": 0}


async def investigate_domain(domain: str) -> dict[str, Any]:
    """Собирает данные, строит граф и сохраняет новое расследование"""
    domain = domain.strip().lower().rstrip(".")
    if not domain:
        raise ValueError("domain не должен быть пустым")

    t0 = time.perf_counter()
    started_at = datetime.now(timezone.utc).replace(tzinfo=None)

    # Резервируем дело до внешних запросов - UNIQUE исключает параллельный сбор дубликатов
    # Если процесс прервётся, останется незавершённое дело с корневой нодой
    async with UnitOfWork() as uow:
        root_entity_id = await uow.entity.ensure_root(domain)
        investigation_id = await uow.investigation.create(root_entity_id)
        await uow.investigation.attach_entities(investigation_id, [root_entity_id], root_entity_id)
        await uow.commit()

    # Независимые сборщики выполняются параллельно
    # return_exceptions позволяет продолжить сбор при отказе одного источника
    dns_data, mail_data, subdomain_data = await asyncio.gather(
        discover_dns(domain),
        discover_mail(domain),
        discover_subdomains(domain),
        return_exceptions=True,
    )

    for result in (dns_data, mail_data, subdomain_data):
        if isinstance(result, asyncio.CancelledError):
            raise result

    errors: dict[str, str] = {}

    # Вместо результата упавшего источника используем пустую структуру
    if isinstance(dns_data, Exception):
        errors["dns"] = f"{type(dns_data).__name__}: {dns_data}"
        dns_data = {"domain": domain, "records": {}, "nameservers": [], "errors": {"dns": errors["dns"]}}

    if isinstance(mail_data, Exception):
        errors["mail"] = f"{type(mail_data).__name__}: {mail_data}"
        mail_data = {"mx": [], "spf": [], "txt": []}

    if isinstance(subdomain_data, Exception):
        errors["crt.sh"] = f"{type(subdomain_data).__name__}: {subdomain_data}"
        subdomain_data = {
            "resolved": [],
            "unresolved": [],
            "source": {"ok": False, "message": errors["crt.sh"], "ms": 0},
        }

    # Обогащение происходит после базового DNS сбора, чтобы уже иметь IP и поддомены
    graph = build_dns_graph(domain, dns_data, mail_data, subdomain_data)
    ips = [node["id"] for node in graph.nodes if node.get("group") == "ip"]

    ripe_status, probe_status = await asyncio.gather(
        _enrich_with_ripe(graph, ips),
        _enrich_with_http_probe(graph, domain, subdomain_data),
    )

    meta = _build_meta(
        dns_data=dns_data,
        mail_data=mail_data,
        subdomain_data=subdomain_data,
        errors=errors,
        ripe_status=ripe_status,
        graph=graph,
        ips=ips,
        t0=t0,
        probe_http=probe_status,
    )

    # Сетевые запросы уже закончились, открываем одну транзакцию для всего графа
    async with UnitOfWork() as uow:
        # Дело могли удалить или изменить во время сбора
        current = await uow.investigation.get_by_id(investigation_id, for_update=True)
        if current is None:
            raise InvestigationNotFound("Расследование не найдено")

        mapping = await uow.entity.insert_nodes(graph.nodes)

        await uow.investigation.attach_entities(
            investigation_id=investigation_id,
            entity_ids=list(mapping.values()),
            root_entity_id=root_entity_id,
        )

        run_id = await uow.discovery.create_run(
            investigation_id=investigation_id,
            started_at=started_at,
        )

        await uow.discovery.insert_source_results(run_id=run_id, sources_meta=meta["sources"])
        await uow.relationships.insert_links(graph.links, mapping, investigation_id)
        await uow.investigation.set_status(investigation_id, meta["investigation_status"])

        # Если любой запрос выше завершится ошибкой, UnitOfWork откатит все изменения
        await uow.commit()

    meta["investigation_id"] = investigation_id
    meta["run_id"] = run_id

    return {**graph.build(), "meta": meta}


async def dns_discover_graph(domain: str) -> dict[str, Any]:
    """Совместимость со старым именем сценария полного сбора"""
    return await investigate_domain(domain)
