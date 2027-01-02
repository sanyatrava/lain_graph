from itertools import batched
from typing import Any

from sqlalchemy.dialects.postgresql import JSONB, insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import func
from sqlalchemy import case, literal, select

from services.repository.models import Entity

class EntityRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def ensure_root(self, domain: str) -> int:
        """Получает id домена или создаёт его, не перезаписывая общую сущность"""
        stmt = (
            pg_insert(Entity)
            .values(type="root", value=domain, details={"id": domain, "label": domain, "group": "root"})
            .on_conflict_do_nothing(index_elements=["value"])
            .returning(Entity.id)
        )
        result = await self.session.execute(stmt)
        entity_id = result.scalar_one_or_none()
        if entity_id is not None:
            return entity_id

        # Вторая транзакция увидит существующую сущность после завершения первой
        return (await self.session.execute(select(Entity.id).where(Entity.value == domain))).scalar_one()

    async def insert_nodes(self, items: list[dict[str, Any]]) -> dict[str, int]:
        """
        Сохраняет узлы и их JSON-объекты в Entity.details порциями
        Возвращает словарь {value: entity_id}
        """
        if not items:
            return {}

        uniq_nodes: dict[str, dict[str, Any]] = {}
        for item in items:
            value = item.get("id", "")
            if value:
                uniq_nodes[value] = item

        if not uniq_nodes:
            return {}

        ent_rows = [
            {
                "type": node.get("group", ""),
                "value": value,
                "details": node,
            }
            for value, node in sorted(uniq_nodes.items())
        ]

        mapping = {}

        # Большие графы сохраняем порциями, не выходя за лимит параметров PostgreSQL
        # Сортировка выше задаёт единый порядок блокировки общих сущностей
        for batch in batched(ent_rows, 1000):
            stmt = pg_insert(Entity).values(list(batch))

            # При повторе DNS не затираем свойства IP, которые ранее записал RIPEstat
            # Слияние выполняется в БД на актуальной строке, а не на старой копии в Python
            empty = literal({}, type_=JSONB)

            def json_object(value):
                return case((func.jsonb_typeof(value) == "object", value), else_=empty)

            properties = json_object(Entity.details["details"]).op("||")(
                json_object(stmt.excluded.details["details"])
            )
            merged = json_object(Entity.details).op("||")(stmt.excluded.details).op("||")(
                func.jsonb_build_object("details", properties)
            )
            upsert_stmt = stmt.on_conflict_do_update(
                index_elements=["value"],
                set_={
                    "type": stmt.excluded.type,
                    "details": merged,
                    "updated_at": func.now(),
                },
            ).returning(Entity.id, Entity.value)

            result = await self.session.execute(upsert_stmt)
            mapping.update({row.value: int(row.id) for row in result.all()})

        return mapping
