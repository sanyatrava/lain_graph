from itertools import batched
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from services.errors import InvestigationAlreadyExists
from services.repository.models import (
    DiscoveryRun,
    Entity,
    Investigation,
    InvestigationEntity,
    Relationship,
    SourceResult,
)


class InvestigationRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    def _investigations_stmt(self):
        # Считаем количество сущностей отдельно, чтобы JOIN не размножал строки дел
        counts = (
            select(
                InvestigationEntity.investigation_id,
                func.count().label("entities_count"),
            )
            .group_by(InvestigationEntity.investigation_id)
            .subquery()
        )

        return (
            select(
                Investigation.id,
                Investigation.root_entity_id,
                Entity.value.label("root_entity_value"),
                Investigation.status,
                Investigation.title,
                Investigation.notes,
                Investigation.created_at,
                Investigation.updated_at,
                func.coalesce(counts.c.entities_count, 0).label("entities_count"),
            )
            .join(Entity, Entity.id == Investigation.root_entity_id)
            .outerjoin(counts, counts.c.investigation_id == Investigation.id)
        )

    async def create(self, root_entity_id: int, status: str = "incomplete") -> int:
        """Создаёт новое дело, не перезаписывая уже существующее"""
        stmt = (
            pg_insert(Investigation)
            .values(root_entity_id=root_entity_id, status=status)
            .on_conflict_do_nothing(index_elements=["root_entity_id"])
            .returning(Investigation.id)
        )
        result = await self.session.execute(stmt)
        investigation_id = result.scalar_one_or_none()

        # При одновременных запросах UNIQUE в базе пропустит только одну вставку
        if investigation_id is None:
            raise InvestigationAlreadyExists("Расследование для этого домена уже существует")

        return investigation_id

    async def get_all(self) -> list[dict[str, Any]]:
        """Возвращает список дел с доменами и количеством сущностей"""
        stmt = self._investigations_stmt().order_by(Investigation.updated_at.desc(), Investigation.id.desc())
        result = await self.session.execute(stmt)
        return [dict(row) for row in result.mappings().all()]

    async def get_by_id(self, investigation_id: int, *, for_update: bool = False) -> dict[str, Any] | None:
        stmt = self._investigations_stmt().where(Investigation.id == investigation_id)

        # Блокируем только строку дела до конца транзакции при изменении или удалении
        if for_update:
            stmt = stmt.with_for_update(of=Investigation)

        result = await self.session.execute(stmt)
        row = result.mappings().one_or_none()
        return dict(row) if row is not None else None

    async def update(self, investigation_id: int, changes: dict[str, Any]) -> None:
        """Обновляет только разрешённые поля дела, без смены корневой сущности"""
        values = {key: changes[key] for key in ("title", "notes") if key in changes}
        stmt = (
            update(Investigation)
            .where(Investigation.id == investigation_id)
            .values(**values, updated_at=func.now())
        )
        await self.session.execute(stmt)

    async def set_status(self, investigation_id: int, status: str) -> None:
        """Обновляет статус и время изменения дела в той же транзакции, что и результаты"""
        stmt = (
            update(Investigation)
            .where(Investigation.id == investigation_id)
            .values(status=status, updated_at=func.now())
        )
        await self.session.execute(stmt)

    async def delete(self, investigation_id: int) -> None:
        """Удаляет дело и его зависимые записи, сохраняя общие сущности"""
        run_ids = select(DiscoveryRun.id).where(DiscoveryRun.investigation_id == investigation_id)

        # Сначала удаляем дочерние записи, на которые ссылаются внешние ключи
        await self.session.execute(delete(SourceResult).where(SourceResult.discovery_run_id.in_(run_ids)))
        await self.session.execute(delete(DiscoveryRun).where(DiscoveryRun.investigation_id == investigation_id))
        await self.clear_investigation_graph(investigation_id)
        await self.session.execute(delete(Investigation).where(Investigation.id == investigation_id))

    async def attach_entities(
        self,
        investigation_id: int,
        entity_ids: list[int],
        root_entity_id: int,
    ) -> None:
        """Привязывает сущности к делу без повторной вставки существующих связей"""
        if not entity_ids:
            return

        rows = [
            {
                "investigation_id": investigation_id,
                "entity_id": entity_id,
                "is_root": entity_id == root_entity_id,
            }
            for entity_id in sorted(set(entity_ids))
        ]

        for batch in batched(rows, 1000):
            stmt = (
                pg_insert(InvestigationEntity)
                .values(list(batch))
                .on_conflict_do_nothing(constraint="uq_inv_entity")
            )
            await self.session.execute(stmt)

    async def get_graph(self, investigation_id: int | None = None) -> dict[str, Any]:
        """
        Читает ноды и рёбра двумя запросами
        Без investigation_id возвращает общий граф всех дел
        """
        # array_agg собирает id всех дел, в которых встречается одна сущность
        nodes_stmt = (
            select(
                Entity.id,
                Entity.type,
                Entity.value,
                Entity.details,
                func.array_agg(InvestigationEntity.investigation_id).label("case_ids"),
            )
            .join(InvestigationEntity, Entity.id == InvestigationEntity.entity_id)
            .group_by(Entity.id)
            .order_by(Entity.id)
        )

        # JOIN с таблицей принадлежности защищает от рёбер без узлов в конкретном деле
        source = aliased(Entity)
        target = aliased(Entity)
        source_case = aliased(InvestigationEntity)
        target_case = aliased(InvestigationEntity)

        links_stmt = (
            select(
                source.value.label("source"),
                target.value.label("target"),
                Relationship.type.label("label"),
                func.array_agg(Relationship.investigation_id).label("case_ids"),
            )
            .select_from(Relationship)
            .join(source, source.id == Relationship.source_id)
            .join(target, target.id == Relationship.target_id)
            .join(source_case, (source_case.entity_id == source.id) &
                  (source_case.investigation_id == Relationship.investigation_id))
            .join(target_case, (target_case.entity_id == target.id) &
                  (target_case.investigation_id == Relationship.investigation_id))
            .group_by(source.value, target.value, Relationship.type)
            .order_by(source.value, target.value, Relationship.type)
        )

        if investigation_id is not None:
            nodes_stmt = nodes_stmt.where(InvestigationEntity.investigation_id == investigation_id)
            links_stmt = (
                links_stmt.where(Relationship.investigation_id == investigation_id)
                .add_columns(Relationship.meta_info)
                .group_by(Relationship.meta_info)
            )

        nodes = []
        for row in (await self.session.execute(nodes_stmt)).mappings():
            # details содержит исходный словарь ноды, но identity и case_ids берём из БД
            node = dict(row["details"] or {})
            node.update(
                id=row["value"],
                label=node.get("label") or row["value"],
                group=node.get("group") or row["type"],
                case_ids=sorted(set(row["case_ids"])),
            )
            nodes.append(node)

        links = []
        for row in (await self.session.execute(links_stmt)).mappings():
            link = dict(row)
            link["case_ids"] = sorted(set(link["case_ids"]))
            links.append(link)

        return {"nodes": nodes, "links": links}

    async def clear_investigation_graph(self, investigation_id: int) -> None:
        """Удаляет связи и принадлежность сущностей к конкретному делу"""
        await self.session.execute(delete(Relationship).where(Relationship.investigation_id == investigation_id))
        await self.session.execute(
            delete(InvestigationEntity).where(InvestigationEntity.investigation_id == investigation_id)
        )
