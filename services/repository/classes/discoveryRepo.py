from datetime import datetime
from typing import Any

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import func

from services.repository.models import DiscoveryRun, SourceResult


class DiscoveryRunRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create_run(
        self,
        investigation_id: int,
        started_at: datetime | None = None,
        status: str = "finished",
    ) -> int:
        """
        Создает запись в DiscoveryRun и возвращает DiscoveryRun.id
        """
        
        stmt = (
            pg_insert(DiscoveryRun)
            .values(
                investigation_id=investigation_id,
                started_at=started_at if started_at is not None else func.now(),
                finished_at=func.now(),
                status=status,
            )
            .returning(DiscoveryRun.id)
        )
        result = await self.session.execute(stmt)
        return result.scalar_one()

    async def insert_source_results(
        self,
        run_id: int,
        sources_meta: dict[str, dict[str, Any]],
    ) -> None:
        """
        Статус каждого источника(crt.sh, ripestat, ...) в конкретном запуске
        """
        
        if not sources_meta:
            return

        rows = []
        for source_name, info in sources_meta.items():
            is_ok = bool(info.get("ok", False))
            rows.append({
                "discovery_run_id": run_id,
                "source": source_name,
                "status": "success" if is_ok else "error",
                "duration_ms": int(info.get("ms", 0)),
                "error_msg": info.get("message") or "",
            })

        stmt = pg_insert(SourceResult).values(rows)
        await self.session.execute(stmt)
