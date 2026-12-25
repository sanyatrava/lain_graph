import sys
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, Query, status, APIRouter
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from services.crtsh import discover_subdomains
from services.graph import GraphBuilder, _add_subdomains_to_graph
from services.repository.uow import UnitOfWork
from services.service import _enrich_with_http_probe

root_path = Path(__file__).resolve().parent.parent
if str(root_path) not in sys.path:
    sys.path.append(str(root_path))
    
    

from services.service import dns_discover_graph

router = APIRouter(
    tags=["MAIN_PAGE"]
)

@router.get("/dns-graph")
async def get_graph(domain: Annotated[str, Query(..., examples="github.com")]):
    try:
        data = await dns_discover_graph(domain)
        return data
    except Exception as e:
        return {"error": str(e), "nodes": [], "links": []}



@router.get("/retry/crtsh", 
        description="retry для crtsh источника"
        )
async def retry_crtsh(domain: str, investigation_id: int):
    
    domain = domain.strip().lower().rstrip(".")
    if not domain or not investigation_id or investigation_id <= 0:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "domain": domain,
                "investigation_id": investigation_id,
            },
        )

    
    graph = GraphBuilder()
    errors: dict[str, str] = {}
    
    try:

        
        graph.add_node(domain, domain, "domain")
        
        # получаем сабдомены от crtsh
        subdomains = await discover_subdomains(domain)
               
        
        # проверяем subdomains на исключение
        if isinstance(subdomains, Exception):
            # если исключение возвраещаем 500 и мета инфу
            errors["crt.sh"] = f"{type(subdomains).__name__}: {subdomains}"
            crt_source = {
                "resolved": [], "unresolved": [],
                "source": {"ok": False, "message": errors["crt.sh"], "ms": 0},
            }
            
            return JSONResponse(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                content={
                    "errors": errors,
                    "source": crt_source
                }
            )
            
        else:
            crt_source = subdomains.get("source", {})
            
       
        # добавляем сабдомены к новому графу 
        _add_subdomains_to_graph(graph, domain, subdomains)
       
        # потом прогоняем их через http_probe и узнаём доступность доменов
        data = await _enrich_with_http_probe(graph, domain, subdomains)
        
        
        if len(graph.nodes) > 1:    
            async with UnitOfWork() as uow:
                # добавляем в БД обновлённые данные
                mapping = await uow.entity.insert_nodes(graph.nodes)
                root_entity_id = mapping[domain]
                
                # добавляем к расследованию сущности
                await uow.investigation.attach_entities(investigation_id, 
                                                        list(mapping.values()),
                                                        root_entity_id
                                                        )
                
                
                # добавляем связи
                await uow.relationships.insert_links(graph.links, mapping, investigation_id)
                # создаём run
                await uow.discovery.create_run(investigation_id=investigation_id)

                await uow.commit()
        
        # возвращаем полученные данные     
        return {
            "nodes": graph.nodes,
            "links": graph.links,
            "data": data,
            "crt.sh": crt_source
        }
        
    except Exception as e:
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": errors, 
                "nodes": graph.nodes,
                "links": graph.links,
                "exception_data": str(e)
            }
        )
    
    





