
from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel
from rich.console import Console

from services.repository.uow import UnitOfWork
from services.service import dns_discover_graph

router = APIRouter(tags=["INVESTIGATION"])
console = Console()


class InvestigationStart(BaseModel):
    domain: str


@router.post("", status_code=status.HTTP_201_CREATED)
async def start_investigation(payload: InvestigationStart) -> dict[str, Any]:
    domain = payload.domain.strip().lower().rstrip(".")
    if not domain:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Укажи домен для расследования")

    async with UnitOfWork() as uow:
        existing = await uow.investigation.get_all_investigations_repo()

    duplicate = next(
        (item for item in existing if str(item.get("root_entity_value", "")).strip().lower().rstrip(".") == domain),
        None,
    )
    if duplicate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Расследование для {domain} уже существует, открой его из списка",
        )

    try:
        return await dns_discover_graph(domain)
    except Exception as exc:
        console.print_exception()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Не удалось начать расследование: {exc}")


@router.get("")
async def get_all_investigations() -> list[dict[str, Any]]:
    """
    Возвращает абсолютно все расследования что есть
    
    ```json
    [
        {
            "id": 2,
            "status": "completed",
            "updated_at": "2026-12-10T21:15:08.915432",
            "root_entity_id": 650,
            "created_at": "2026-11-24T17:14:56.383536",
            "root_entity_value": "github.com"
        }
    ]
    ```
    """
    
    try:
    
        async with UnitOfWork() as uow:
            invest = await uow.investigation.get_all_investigations_repo()
            
            return invest
        
    except Exception as e:
        console.print(e)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Couldn`t fetch investigation list"
        )


@router.get("/network")
async def get_investigation_network(active_id: int | None = None) -> dict[str, Any]:
    """Возвращает общий граф расследований и явные связи по общим сущностям"""
    try:
        async with UnitOfWork() as uow:
            investigations = await uow.investigation.get_all_investigations_repo()
            snapshots: list[tuple[dict[str, Any], dict[str, Any]]] = []
            for item in investigations:
                graph = await uow.investigation.get_investigation_graph(int(item["id"]))
                if graph.get("nodes"):
                    snapshots.append((item, graph))

        nodes_by_id: dict[str, dict[str, Any]] = {}
        links_by_key: dict[str, dict[str, Any]] = {}
        roots: list[tuple[str, set[str]]] = []

        for item, graph in snapshots:
            root = str(item.get("root_entity_value", "")).strip().lower().rstrip(".")
            entity_ids: set[str] = set()
            for node in graph.get("nodes", []):
                if not isinstance(node, dict) or not node.get("id"):
                    continue
                node_id = str(node["id"])
                entity_ids.add(node_id)
                current = nodes_by_id.get(node_id)
                if current is None:
                    nodes_by_id[node_id] = dict(node)
                else:
                    current["details"] = {**(current.get("details") or {}), **(node.get("details") or {})}
                    for field in ("label", "group", "title", "description"):
                        if node.get(field):
                            current[field] = node[field]

            for link in graph.get("links", []):
                if not isinstance(link, dict) or not link.get("source") or not link.get("target"):
                    continue
                source = str(link["source"])
                target = str(link["target"])
                label = str(link.get("label", ""))
                key = f"{source}|{target}|{label}"
                links_by_key[key] = {"source": source, "target": target, "label": label}

            if root:
                roots.append((root, entity_ids))

        for index, (left_root, left_entities) in enumerate(roots):
            for right_root, right_entities in roots[index + 1 :]:
                shared = (left_entities & right_entities) - {left_root, right_root}
                if not shared or left_root not in nodes_by_id or right_root not in nodes_by_id:
                    continue
                key = f"{left_root}|{right_root}|cross-investigation"
                links_by_key[key] = {
                    "source": left_root,
                    "target": right_root,
                    "label": f"cross-investigation:{len(shared)}",
                }

        selected = active_id if active_id and any(int(item["id"]) == active_id for item, _ in snapshots) else None
        nodes = list(nodes_by_id.values())
        links = list(links_by_key.values())
        return {
            "nodes": nodes,
            "links": links,
            "meta": {
                "investigation_id": selected,
                "network": True,
                "counts": {
                    "entities": len(nodes),
                    "relationships": len(links),
                    "ips": sum(1 for node in nodes if node.get("group") == "ip"),
                },
            },
        }
    except Exception as exc:
        console.print(str(exc))
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Internal server error")


@router.get("/{investigation_id}")
async def get_investigation(investigation_id: int) -> dict[str, Any]:
    """
    Возвращает ноды и связи конкретного расследования
    ```json
    {
        "nodes": result_graph["nodes"],
        "links": result_graph["links"],
        
        "source": "DataBase"
    }
    ```
    """
    
    
    if not investigation_id or investigation_id <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No Investigation id"
        )
    
    
    try:
        
        async with UnitOfWork() as ouw:
            
            result_graph = await ouw.investigation.get_investigation_graph(investigation_id)
        
        if not result_graph or not result_graph.get("nodes"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid investigation id"
            )
        
        
        return {
            "nodes": result_graph["nodes"],
            "links": result_graph["links"],
            "meta": {
                "investigation_id": investigation_id,
                "source": "DataBase",
                "counts": {
                    "entities": len(result_graph["nodes"]),
                    "relationships": len(result_graph["links"]),
                },
            },
        }
    
    except HTTPException:
        raise
    except Exception as e:
        console.print(str(e))
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal server error",
        )
