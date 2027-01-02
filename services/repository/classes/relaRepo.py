from itertools import batched
from typing import Any

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import func

from services.repository.models import Relationship


class RelationshipsRepo:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def insert_links(
        self,
        links: list[dict[str, Any]],
        mapped_rows: dict[str, int],
        investigation_id: int
    ) -> list[int]:
        """
        Принимает список связей [{'source': 'github.com', 'target': '140.82.121.3', 'label': 'A'}, ...]
        и словарь маппинга {value: entity_id}
        Возвращает список ID созданных/обновленных связей
        """
        if not links or not mapped_rows:
            return []

        # дедуплицируем связи по ключу (source_id, target_id, type)
        # и подменяем строковые имена на реальные ID из базы
        unique_rels: dict[tuple[int, int, str], dict[str, Any]] = {}

        for link in links:
            source_val = link.get("source")
            target_val = link.get("target")
            rel_type = link.get("label", "")

            source_id = mapped_rows.get(source_val) if source_val else None
            target_id = mapped_rows.get(target_val) if target_val else None

            # Если какой-то узел не нашелся в mapping
            if source_id is None or target_id is None:
                continue

            key = (source_id, target_id, rel_type)
            unique_rels[key] = {
                "investigation_id": investigation_id,
                "source_id": source_id,
                "target_id": target_id,
                "type": rel_type,
                "meta_info": link.get("meta_info")
            }

        if not unique_rels:
            return []

        ids = []
        rows = [unique_rels[key] for key in sorted(unique_rels)]
        # UPSERT по составному ограничению uq_rel_source_target_type
        for batch in batched(rows, 1000):
            stmt = pg_insert(Relationship).values(list(batch))
            upsert_stmt = stmt.on_conflict_do_update(
                constraint="uq_rel_source_target_type",
                set_={
                    "meta_info": stmt.excluded.meta_info,
                    "updated_at": func.now(),
                },
            ).returning(Relationship.id)
            result = await self.session.execute(upsert_stmt)
            ids.extend(int(row_id) for row_id in result.scalars().all())

        return ids
