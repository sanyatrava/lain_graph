from datetime import datetime
from typing import Any

from sqlalchemy.dialects.postgresql import distinct_on, insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, select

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
        Создаёт запись в DiscoveryRun и возвращает DiscoveryRun.id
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

    async def latest_sources(self, investigation_id: int) -> tuple[int | None, dict[str, Any]]:
        """Возвращает последний статус отдельно для каждого источника"""
        stmt = (
            select(
                DiscoveryRun.id.label("run_id"),
                SourceResult.source,
                SourceResult.status,
                SourceResult.duration_ms,
                SourceResult.error_msg,
            )
            .join(SourceResult, SourceResult.discovery_run_id == DiscoveryRun.id)
            .where(DiscoveryRun.investigation_id == investigation_id)
            .ext(distinct_on(SourceResult.source))
            .order_by(SourceResult.source, DiscoveryRun.id.desc(), SourceResult.id.desc())
        )

        rows = (await self.session.execute(stmt)).mappings().all()
        sources = {}

        # Повтор одного источника не должен стирать статусы остальных источников
        for row in rows:
            sources[row["source"]] = {
                "ok": row["status"] == "success",
                "message": row["error_msg"] or None,
                "ms": row["duration_ms"],
            }

        return max((row["run_id"] for row in rows), default=None), sources

    async def list_runs(self, investigation_id: int) -> list[dict[str, Any]]:
        """Возвращает историю запусков вместе со статусами всех источников"""
        stmt = (
            select(
                DiscoveryRun.id,
                DiscoveryRun.status,
                DiscoveryRun.started_at,
                DiscoveryRun.finished_at,
                SourceResult.source,
                SourceResult.status.label("source_status"),
                SourceResult.duration_ms,
                SourceResult.error_msg,
            )
            .outerjoin(SourceResult, SourceResult.discovery_run_id == DiscoveryRun.id)
            .where(DiscoveryRun.investigation_id == investigation_id)
            .order_by(DiscoveryRun.id.desc(), SourceResult.id)
        )
        grouped: dict[int, dict[str, Any]] = {}
        for row in (await self.session.execute(stmt)).mappings():
            item = grouped.setdefault(row["id"], {
                "id": row["id"],
                "status": row["status"],
                "started_at": row["started_at"],
                "finished_at": row["finished_at"],
                "sources": {},
            })
            if row["source"]:
                item["sources"][row["source"]] = {
                    "ok": row["source_status"] == "success",
                    "message": row["error_msg"] or None,
                    "ms": row["duration_ms"],
                }
        return list(grouped.values())
