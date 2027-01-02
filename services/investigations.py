import re
from typing import Any

from services.errors import InvestigationNotFound
from services.repository.uow import UnitOfWork
from services.service import investigate_domain


async def require_investigation(
    uow: UnitOfWork,
    investigation_id: int,
    *,
    for_update: bool = False,
) -> dict[str, Any]:
    """Общая проверка существования дела перед чтением или изменением"""
    investigation = await uow.investigation.get_by_id(investigation_id, for_update=for_update)
    if investigation is None:
        raise InvestigationNotFound("Расследование не найдено")
    return investigation


def _graph_counts(graph: dict[str, Any]) -> dict[str, int]:
    return {
        "entities": len(graph["nodes"]),
        "relationships": len(graph["links"]),
        "ips": sum(node["group"] == "ip" for node in graph["nodes"]),
    }


def _mark_roots(graph: dict[str, Any], investigations: list[dict[str, Any]]) -> None:
    # Тип общей сущности мог измениться при сборе другого дела
    # Корневой домен определяется принадлежностью к расследованиям
    roots = {item["root_entity_value"] for item in investigations}
    for node in graph["nodes"]:
        if node["id"] in roots:
            node["group"] = "root"


async def start_investigation(domain: str) -> dict[str, Any]:
    return await investigate_domain(domain)


async def list_investigations() -> list[dict[str, Any]]:
    async with UnitOfWork() as uow:
        return await uow.investigation.get_all()


async def list_runs(investigation_id: int) -> list[dict[str, Any]]:
    async with UnitOfWork() as uow:
        await require_investigation(uow, investigation_id)
        return await uow.discovery.list_runs(investigation_id)


def _ownership_values(node: dict[str, Any], kind: str) -> set[str]:
    if node.get("group") not in {"asn", "prefix"}:
        return set()
    details = node.get("details") or {}
    values: set[str] = set()
    for key, raw in details.items():
        key_text = str(key)
        text = str(raw)
        if kind == "org" and re.search(r"организац|organization|owner|org[-_ ]?id", key_text, re.I):
            text = re.sub(r"^[A-Z0-9_-]+ - ", "", text, flags=re.I).strip()
            if text and not re.fullmatch(r"(?:n/a|unknown|не определ[её]н|AS\d+)", text, re.I):
                values.add(re.sub(r"\s+", " ", text).casefold())
        if kind == "email" and re.search(r"email|e-mail|почт|контакт", key_text, re.I):
            values.update(match.casefold() for match in re.findall(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}", text))
    return values


async def reverse_search(kind: str, value: str) -> dict[str, Any]:
    query = re.sub(r"\s+", " ", value.strip()).casefold()
    async with UnitOfWork() as uow:
        investigations = await uow.investigation.get_all()
        graph = await uow.investigation.get_graph()

    matching_nodes = [node for node in graph["nodes"] if query in _ownership_values(node, kind)]
    matching_ids = {case_id for node in matching_nodes for case_id in node.get("case_ids", [])}
    cases = [item for item in investigations if item["id"] in matching_ids]
    return {
        "query": value.strip(),
        "kind": kind,
        "cases": cases,
        "evidence": matching_nodes,
    }


async def get_investigation(investigation_id: int) -> dict[str, Any]:
    async with UnitOfWork() as uow:
        investigation = await require_investigation(uow, investigation_id)
        graph = await uow.investigation.get_graph(investigation_id)
        run_id, sources = await uow.discovery.latest_sources(investigation_id)

    _mark_roots(graph, [investigation])
    return {
        **graph,
        "meta": {
            "investigation_id": investigation_id,
            "investigation": investigation,
            "investigation_status": investigation["status"],
            "run_id": run_id,
            "sources": sources,
            "source": "DataBase",
            "counts": _graph_counts(graph),
        },
    }


async def get_network(active_id: int | None = None) -> dict[str, Any]:
    async with UnitOfWork() as uow:
        investigations = await uow.investigation.get_all()

        if active_id is not None and not any(item["id"] == active_id for item in investigations):
            raise InvestigationNotFound("Расследование не найдено")

        # Количество SQL запросов не зависит от количества сохранённых дел
        graph = await uow.investigation.get_graph()
        run_id, sources = (None, {})
        if active_id is not None:
            run_id, sources = await uow.discovery.latest_sources(active_id)

    _mark_roots(graph, investigations)
    active = next((item for item in investigations if item["id"] == active_id), None)

    cases = [
        {
            **item,
            "domain": item["root_entity_value"],
        }
        for item in investigations
    ]

    return {
        **graph,
        "meta": {
            "investigation_id": active_id,
            "network": True,
            "investigation_status": active["status"] if active else None,
            "cases": cases,
            "run_id": run_id,
            "sources": sources,
            "counts": _graph_counts(graph),
        },
    }


async def update_investigation(investigation_id: int, changes: dict[str, Any]) -> dict[str, Any]:
    async with UnitOfWork() as uow:
        await require_investigation(uow, investigation_id, for_update=True)
        await uow.investigation.update(investigation_id, changes)
        investigation = await require_investigation(uow, investigation_id)
        await uow.commit()
        return investigation


async def delete_investigation(investigation_id: int) -> None:
    async with UnitOfWork() as uow:
        await require_investigation(uow, investigation_id, for_update=True)
        await uow.investigation.delete(investigation_id)
        await uow.commit()
