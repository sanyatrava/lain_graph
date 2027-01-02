import logging
import time
from datetime import datetime, timezone
from enum import StrEnum
from typing import Any

from services.crtsh import discover_subdomains
from services.dns_records import discover_dns
from services.graph import GraphBuilder, _add_subdomains_to_graph, build_dns_graph
from services.investigations import require_investigation
from services.investigation_status import calculate_investigation_status
from services.ip_info import build_ip_graph, enrich_ips
from services.mail import discover_mail
from services.repository.uow import UnitOfWork
from services.service import _enrich_with_http_probe


logger = logging.getLogger(__name__)


class Source(StrEnum):
    DNS = "dns"
    MAIL = "mail"
    CERTIFICATES = "crt.sh"
    HTTP = "probe_http"
    RIPE = "ripestat"


def _status(ok: bool, started: float, message: str | None = None) -> dict[str, Any]:
    return {
        "ok": ok,
        "message": message,
        "ms": int((time.perf_counter() - started) * 1000),
    }


async def _retry_dns(domain: str) -> tuple[GraphBuilder, dict[str, Any]]:
    started = time.perf_counter()
    data = await discover_dns(domain)
    errors = data.get("errors", {})
    graph = build_dns_graph(domain, data, {}, {})
    return graph, _status(not bool(errors), started, "; ".join(errors.values()) or None)


async def _retry_mail(domain: str) -> tuple[GraphBuilder, dict[str, Any]]:
    started = time.perf_counter()
    data = await discover_mail(domain)
    graph = build_dns_graph(domain, {}, data, {})
    errors = data.get("errors", {})
    return graph, _status(not bool(errors), started, "; ".join(errors.values()) or None)


async def _retry_certificates(domain: str) -> tuple[GraphBuilder, dict[str, Any]]:
    started = time.perf_counter()
    subdomains = await discover_subdomains(domain)
    certificate_status = subdomains.get("source", _status(True, started))
    graph = GraphBuilder()

    # Даже при частичной ошибке сохраняем уже найденные поддомены
    if certificate_status["ok"] or subdomains.get("resolved") or subdomains.get("unresolved"):
        graph.add_node(domain, domain, "root")
        _add_subdomains_to_graph(graph, domain, subdomains)

    # HTTP зависит от crt.sh - записываем оба результата, а не только запрошенный источник
    probe_status = await _enrich_with_http_probe(graph, domain, subdomains)
    return graph, {Source.CERTIFICATES.value: certificate_status, Source.HTTP.value: probe_status}


async def _retry_ripe(nodes: list[dict[str, Any]]) -> tuple[GraphBuilder, dict[str, Any]]:
    started = time.perf_counter()
    graph = GraphBuilder()

    for node in nodes:
        if node["group"] != "ip":
            continue
        graph.add_node(
            node["id"],
            node["label"],
            node["group"],
        )

    ips = [node["id"] for node in nodes if node["group"] == "ip"]
    data = await enrich_ips(ips)
    build_ip_graph(data, graph.add_node, graph.add_link, graph.update_node)
    errors = data.get("errors", [])
    return graph, _status(not bool(errors), started, f"{len(errors)} запросов не удались" if errors else None)


async def retry_source(investigation_id: int, source: Source) -> dict[str, Any]:
    # Домен берём из БД, клиент не может подставить чужой домен для заданного id
    async with UnitOfWork() as uow:
        investigation = await require_investigation(uow, investigation_id)
        nodes = []
        if source == Source.RIPE:
            graph = await uow.investigation.get_graph(investigation_id)
            nodes = graph["nodes"]

    domain = investigation["root_entity_value"]
    started = time.perf_counter()
    started_at = datetime.now(timezone.utc).replace(tzinfo=None)

    # Здесь выполняются внешние запросы, сессия БД уже закрыта
    try:
        if source == Source.DNS:
            graph, source_status = await _retry_dns(domain)
            sources = {source.value: source_status}
        elif source == Source.MAIL:
            graph, source_status = await _retry_mail(domain)
            sources = {source.value: source_status}
        elif source in (Source.CERTIFICATES, Source.HTTP):
            graph, sources = await _retry_certificates(domain)
        else:
            graph, source_status = await _retry_ripe(nodes)
            sources = {source.value: source_status}
    except Exception:
        logger.exception("Ошибка сбора источника %s для дела %s", source, investigation_id)
        graph = GraphBuilder()
        failed = _status(False, started, "Источник не ответил или вернул ошибку")
        sources = {source.value: failed}
        if source in (Source.CERTIFICATES, Source.HTTP):
            sources = {Source.CERTIFICATES.value: failed, Source.HTTP.value: failed}

    async with UnitOfWork() as uow:
        # Пока шёл внешний запрос, дело могли удалить
        # Блокируем строку перед сохранением, чтобы DELETE и retry не конфликтовали
        current = await require_investigation(uow, investigation_id, for_update=True)

        if graph.nodes:
            mapping = await uow.entity.insert_nodes(graph.nodes)
            await uow.investigation.attach_entities(investigation_id, list(mapping.values()), current["root_entity_id"])
            await uow.relationships.insert_links(graph.links, mapping, investigation_id)

        # Сохраняем статус даже при отказе внешнего источника
        run_id = await uow.discovery.create_run(investigation_id, started_at=started_at)
        await uow.discovery.insert_source_results(run_id, sources)
        # Статус считаем из БД под блокировкой дела, с учётом прошлых попыток
        _, latest = await uow.discovery.latest_sources(investigation_id)
        investigation_status = calculate_investigation_status(latest)
        await uow.investigation.set_status(investigation_id, investigation_status)
        await uow.commit()

    return {
        "nodes": graph.nodes,
        "links": graph.links,
        "data": sources[source.value],
        "probe": sources.get(Source.HTTP.value) if source == Source.CERTIFICATES else None,
        "investigation_status": investigation_status,
        "run_id": run_id,
        "sources": latest,
    }
