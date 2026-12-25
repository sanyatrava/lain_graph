from typing import Any

from fastapi.encoders import jsonable_encoder
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased
from sqlalchemy.sql import func

from services.repository.models import (
    Entity,
    Investigation,
    InvestigationEntity,
    Relationship,
)


class InvestigationRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, root_entity_id: int, status: str = "completed") -> int:
        """Создаёт или обновляет расследование для корневой сущности и возвращает investigation_id"""
        stmt = (
            pg_insert(Investigation)
            .values(root_entity_id=root_entity_id, status=status)
            .on_conflict_do_update(
                index_elements=["root_entity_id"],
                set_={"status": status, "updated_at": func.now()},
            )
            .returning(Investigation.id)
        )
        result = await self.session.execute(stmt)
        return int(result.scalar_one())

    async def attach_entities(
        self,
        investigation_id: int,
        entity_ids: list[int],
        root_entity_id: int,
    ) -> None:
        """Привязывает все найденные сущности к конкретному расследованию"""
        if not entity_ids:
            return

        rows = [
            {
                "investigation_id": investigation_id,
                "entity_id": ent_id,
                "is_root": (ent_id == root_entity_id),
            }
            for ent_id in set(entity_ids)
        ]

        stmt = (
            pg_insert(InvestigationEntity)
            .values(rows)
            .on_conflict_do_nothing(constraint="uq_inv_entity")
        )
        await self.session.execute(stmt)

    async def get_investigation_graph(self, investigation_id: int) -> dict[str, Any]:
        """
        Читает сохраненный граф из БД и сразу возвращает структуру
        {"nodes": [...], "links": [...]}
        """
        # Забираем все узлы расследования
        nodes_stmt = (
            select(Entity.id, Entity.type, Entity.value, Entity.details)
            .join(InvestigationEntity, Entity.id == InvestigationEntity.entity_id)
            .where(InvestigationEntity.investigation_id == investigation_id)
        )
        nodes_res = await self.session.execute(nodes_stmt)

        nodes: list[dict[str, Any]] = []
        for row in nodes_res.all():
            # В details уже лежит полный словарь ноды, но на всякий случай страхуемся
            if row.details and isinstance(row.details, dict):
                nodes.append(row.details)
            else:
                nodes.append({
                    "id": row.value,
                    "label": row.value,
                    "group": row.type,
                })

        if not nodes:
            return {"nodes": [], "links": []}

        # Забираем все связи этого расследования (сразу джойним строковые value для source и target)
        src_entity = aliased(Entity)
        tgt_entity = aliased(Entity)

        links_stmt = (
            select(
                src_entity.value.label("source"),
                tgt_entity.value.label("target"),
                Relationship.type.label("label"),
                Relationship.meta_info,
            )
            .join(src_entity, Relationship.source_id == src_entity.id)
            .join(tgt_entity, Relationship.target_id == tgt_entity.id)
            .where(Relationship.investigation_id == investigation_id)
        )
        links_res = await self.session.execute(links_stmt)

        links: list[dict[str, Any]] = []
        for row in links_res.all():
            link_item: dict[str, Any] = {
                "source": row.source,
                "target": row.target,
                "label": row.label,
            }
            if row.meta_info:
                link_item["meta_info"] = row.meta_info
            links.append(link_item)

        return {"nodes": nodes, "links": links}

    async def clear_investigation_graph(self, investigation_id: int) -> None:
        
        """
        Очищает старые записи в расследовании
        """
        
        
        await self.session.execute(
            delete(Relationship).where(Relationship.investigation_id == investigation_id)
        )
        await self.session.execute(
            delete(InvestigationEntity).where(InvestigationEntity.investigation_id == investigation_id)
        )


    async def get_all_investigations_repo(self):
        stmt = select(Investigation, Entity.value).join(Entity, Entity.id == Investigation.root_entity_id)
        query = await self.session.execute(stmt)
        result = query.all()
        
        return [
            {
                **jsonable_encoder(inv),
                "root_entity_value": value,
            }
            for inv, value in result
        ]
