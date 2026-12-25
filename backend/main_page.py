import sys
import time
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, status

from services.crtsh import discover_subdomains
from services.dns_records import discover_dns
from services.graph import GraphBuilder, _add_subdomains_to_graph, build_dns_graph
from services.ip_info import build_ip_graph, enrich_ips
from services.mail import discover_mail
from services.repository.uow import UnitOfWork
from services.service import _enrich_with_http_probe, dns_discover_graph

root_path = Path(__file__).resolve().parent.parent
if str(root_path) not in sys.path:
    sys.path.append(str(root_path))

router = APIRouter(tags=["MAIN_PAGE"])


SOURCE_ALIASES = {
    "crtsh": "crt.sh",
    "crt.sh": "crt.sh",
    "dns": "dns",
    "mail": "mail",
    "probe_http": "probe_http",
    "http": "probe_http",
    "ripestat": "ripestat",
    "ripe": "ripestat",
}


def _status(ok: bool, message: str | None = None, started: float | None = None, ms: int | None = None) -> dict[str, Any]:
    elapsed = ms if ms is not None else int((time.perf_counter() - started) * 1000) if started is not None else 0
    return {"ok": ok, "message": message, "ms": elapsed}


def _source_key(source: str) -> str:
    return SOURCE_ALIASES.get(source.strip().lower(), "")


async def _save_retry_graph(
    domain: str,
    investigation_id: int,
    source: str,
    graph: GraphBuilder,
    source_status: dict[str, Any],
) -> dict[str, Any]:
    async with UnitOfWork() as uow:
        mapping = await uow.entity.insert_nodes(graph.nodes)
        root_entity_id = mapping.get(domain)
        if root_entity_id is not None:
            await uow.investigation.attach_entities(investigation_id, list(mapping.values()), root_entity_id)
        await uow.relationships.insert_links(graph.links, mapping, investigation_id)
        run_id = await uow.discovery.create_run(investigation_id=investigation_id)
        await uow.discovery.insert_source_results(run_id, {source: source_status})
        await uow.commit()

    return {"nodes": graph.nodes, "links": graph.links, "data": source_status}


@router.get("/dns-graph")
async def get_graph(domain: Annotated[str, Query(..., examples="github.com")]):
    try:
        return await dns_discover_graph(domain)
    except Exception as exc:
        return {"error": str(exc), "nodes": [], "links": []}


@router.get(
    "/retry/{source}",
    description="Повторяет один источник и добавляет его результат к расследованию",
)
async def retry_source(source: str, domain: str, investigation_id: int) -> dict[str, Any]:
    domain = domain.strip().lower().rstrip(".")
    source_name = _source_key(source)
    if not domain or investigation_id <= 0 or not source_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Неверные параметры повторного запроса")

    started = time.perf_counter()

    try:
        if source_name == "dns":
            data = await discover_dns(domain)
            errors = data.get("errors", {})
            graph = build_dns_graph(domain, data, {"mx": [], "spf": []}, {"resolved": [], "unresolved": []})
            source_status = _status(not bool(errors), "; ".join(errors.values()) or None, started)

        elif source_name == "mail":
            data = await discover_mail(domain)
            graph = build_dns_graph(domain, {"records": {}, "nameservers": []}, data, {"resolved": [], "unresolved": []})
            source_status = _status(True, None, started)

        elif source_name in {"crt.sh", "probe_http"}:
            subdomains = await discover_subdomains(domain)
            if isinstance(subdomains, Exception):
                source_status = _status(False, f"{type(subdomains).__name__}: {subdomains}", started)
                return {"nodes": [], "links": [], "data": source_status}

            graph = GraphBuilder()
            graph.add_node(domain, domain, "root")
            _add_subdomains_to_graph(graph, domain, subdomains)
            probe_status = await _enrich_with_http_probe(graph, domain, subdomains)
            source_status = subdomains.get("source", _status(True, None, started)) if source_name == "crt.sh" else probe_status

        else:
            async with UnitOfWork() as uow:
                current = await uow.investigation.get_investigation_graph(investigation_id)

            graph = GraphBuilder()
            current_nodes = current.get("nodes", [])
            for node in current_nodes:
                if isinstance(node, dict) and node.get("id"):
                    graph.add_node(
                        str(node["id"]),
                        str(node.get("label", node["id"])),
                        str(node.get("group", "other")),
                        title=node.get("title"),
                        details=node.get("details"),
                    )
            ips = [str(node["id"]) for node in current_nodes if isinstance(node, dict) and node.get("group") == "ip"]
            data = await enrich_ips(ips)
            build_ip_graph(data, graph.add_node, graph.add_link, graph.update_node)
            errors = data.get("errors", [])
            source_status = _status(not bool(errors), f"{len(errors)} запросов не удались" if errors else None, started, data.get("ms"))

        return await _save_retry_graph(domain, investigation_id, source_name, graph, source_status)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Не удалось повторить источник {source_name}: {exc}")
