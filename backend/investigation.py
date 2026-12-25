
from typing import Any

from fastapi import APIRouter, HTTPException, status
from rich.console import Console

from services.repository.uow import UnitOfWork

router = APIRouter(tags=["INVESTIGATION"])
console = Console()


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
