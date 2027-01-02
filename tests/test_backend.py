import asyncio
import os
import unittest
from contextlib import ExitStack
from uuid import uuid4
from unittest.mock import AsyncMock, patch

import httpx
from sqlalchemy import event, func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from backend.main import app
from backend.schemas import InvestigationStart
from services.errors import InvestigationAlreadyExists
from services.repository.models import Base, DiscoveryRun, Entity, Investigation, SourceResult
from services.repository.uow import UnitOfWork


API = "/api/investigations"
TEST_DATABASE_URL = os.getenv("NODIN_TEST_DATABASE_URL") or os.getenv("LAIN_TEST_DATABASE_URL")


class ApiValidationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://localhost:8000",
        )
        self.addAsyncCleanup(self.client.aclose)

    async def test_local_host_and_origin(self):
        response = await self.client.get("/openapi.json", headers={"Host": "attacker.example"})
        self.assertEqual(response.status_code, 400)
        response = await self.client.post(API, json={}, headers={"Origin": "https://attacker.example"})
        self.assertEqual(response.status_code, 403)
        response = await self.client.post(API, json={}, headers={"Origin": "http://localhost:3000"})
        self.assertEqual(response.status_code, 422)

    async def test_domain_validation(self):
        self.assertEqual(InvestigationStart(domain=" EXAMPLE.COM. ").domain, "example.com")
        self.assertEqual(InvestigationStart(domain="пример.рф").domain, "xn--e1afmkfd.xn--p1ai")
        for value in ("", "https://example.com", "example.com/path", "a..b", "127.0.0.1"):
            with self.subTest(value=value):
                response = await self.client.post(API, json={"domain": value})
                self.assertEqual(response.status_code, 422)

    async def test_update_and_source_validation(self):
        for body in ({}, {"domain": "other.example"}, {"title": "a" * 121}):
            response = await self.client.patch(f"{API}/1", json=body)
            self.assertEqual(response.status_code, 422)

        response = await self.client.post(f"{API}/1/sources/unknown/retry")
        self.assertEqual(response.status_code, 422)

        response = await self.client.get(f"{API}/0")
        self.assertEqual(response.status_code, 422)

    async def test_legacy_writing_get_endpoints_removed(self):
        for path in ("/api/dns-graph", "/api/retry/dns"):
            self.assertEqual((await self.client.get(path)).status_code, 404)

    async def test_swagger_contains_crud_and_retry(self):
        response = await self.client.get("/openapi.json")
        paths = response.json()["paths"]
        self.assertEqual(set(paths[API]), {"get", "post"})
        self.assertEqual(set(paths[f"{API}/{{investigation_id}}"]), {"get", "patch", "delete"})
        self.assertIn(f"{API}/network", paths)
        self.assertIn(f"{API}/reverse-search", paths)
        self.assertIn(f"{API}/{{investigation_id}}/runs", paths)
        self.assertIn(f"{API}/{{investigation_id}}/sources/{{source}}/retry", paths)


@unittest.skipUnless(TEST_DATABASE_URL, "Для интеграционных тестов задай NODIN_TEST_DATABASE_URL")
class InvestigationIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        # Каждый тест получает отдельную схему PostgreSQL, чужие таблицы не изменяются
        self.schema = f"nodin_test_{uuid4().hex}"
        self.engine = create_async_engine(
            TEST_DATABASE_URL,
            connect_args={"server_settings": {"search_path": self.schema}},
        )
        self.addAsyncCleanup(self.engine.dispose)

        async with self.engine.begin() as conn:
            await conn.execute(CreateSchema(self.schema))
            await conn.run_sync(Base.metadata.create_all)

        async def drop_schema():
            async with self.engine.begin() as conn:
                await conn.execute(DropSchema(self.schema, cascade=True))

        self.addAsyncCleanup(drop_schema)

        self.factory = async_sessionmaker(self.engine, expire_on_commit=False)

        def uow():
            return UnitOfWork(self.factory)

        # Подменяем только источники данных и подключение к тестовой БД
        # HTTP роутеры, сервисы, транзакции и SQL запросы работают по-настоящему
        mocks = ExitStack()
        self.addCleanup(mocks.close)
        for module in ("services.investigations", "services.service", "services.retry"):
            mocks.enter_context(patch(f"{module}.UnitOfWork", uow))

        self.dns = mocks.enter_context(patch(
            "services.service.discover_dns",
            AsyncMock(return_value={"records": {"A": ["192.0.2.1"]}, "errors": {}}),
        ))
        mocks.enter_context(patch("services.service.discover_mail", AsyncMock(return_value={})))
        mocks.enter_context(patch("services.service.discover_subdomains", AsyncMock(return_value={})))
        for name in ("_enrich_with_http_probe", "_enrich_with_ripe"):
            mocks.enter_context(patch(
                f"services.service.{name}",
                AsyncMock(return_value={"ok": True, "message": None, "ms": 1}),
            ))

        self.retry_dns = mocks.enter_context(patch(
            "services.retry.discover_dns",
            AsyncMock(return_value={"records": {"A": ["192.0.2.2"]}, "errors": {}}),
        ))

        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://localhost:8000",
        )
        self.addAsyncCleanup(self.client.aclose)

    async def create_case(self, domain: str) -> int:
        response = await self.client.post(API, json={"domain": domain})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["meta"]["investigation_id"]

    async def test_crud_and_shared_graph(self):
        first = await self.create_case("alpha.example")
        second = await self.create_case("beta.example")

        duplicate = await self.client.post(API, json={"domain": "ALPHA.EXAMPLE."})
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(self.dns.await_count, 2)

        cases = (await self.client.get(API)).json()
        self.assertEqual(len(cases), 2)
        self.assertEqual({item["entities_count"] for item in cases}, {2})

        network = (await self.client.get(f"{API}/network")).json()
        shared = next(node for node in network["nodes"] if node["id"] == "192.0.2.1")
        self.assertEqual(shared["case_ids"], sorted([first, second]))
        self.assertEqual(len(network["links"]), 2)

        item = await self.client.patch(f"{API}/{first}", json={"title": "Дело A", "notes": "Проверка"})
        self.assertEqual(item.status_code, 200, item.text)
        self.assertEqual(item.json()["title"], "Дело A")

        item = await self.client.patch(f"{API}/{first}", json={"notes": None})
        self.assertIsNone(item.json()["notes"])
        self.assertEqual(item.json()["title"], "Дело A")

        graph = (await self.client.get(f"{API}/{first}")).json()
        self.assertEqual(graph["meta"]["investigation"]["title"], "Дело A")
        self.assertEqual(len(graph["nodes"]), 2)
        self.assertTrue(graph["meta"]["sources"]["dns"]["ok"])

        deleted = await self.client.delete(f"{API}/{first}")
        self.assertEqual(deleted.status_code, 204, deleted.text)
        self.assertEqual(deleted.content, b"")
        self.assertEqual((await self.client.get(f"{API}/{first}")).status_code, 404)

        remaining = (await self.client.get(f"{API}/network")).json()
        shared = next(node for node in remaining["nodes"] if node["id"] == "192.0.2.1")
        self.assertEqual(shared["case_ids"], [second])

        async with self.factory() as session:
            count = await session.scalar(select(func.count()).select_from(DiscoveryRun).where(
                DiscoveryRun.investigation_id == first
            ))
            self.assertEqual(count, 0)
            count = await session.scalar(select(func.count()).select_from(SourceResult))
            self.assertEqual(count, 5)

    async def test_retry_uses_saved_domain_and_persists_failure(self):
        case_id = await self.create_case("alpha.example")
        retry_url = f"{API}/{case_id}/sources/dns/retry"

        response = await self.client.post(retry_url)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["data"]["ok"])
        self.assertEqual(response.json()["investigation_status"], "completed")
        self.retry_dns.assert_awaited_once_with("alpha.example")

        graph = (await self.client.get(f"{API}/{case_id}")).json()
        self.assertEqual({node["id"] for node in graph["nodes"]}, {
            "alpha.example", "192.0.2.1", "192.0.2.2",
        })

        self.retry_dns.side_effect = TimeoutError("Не ответил")
        with self.assertLogs("services.retry", level="ERROR"):
            response = await self.client.post(retry_url)

        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["data"]["ok"])
        self.assertEqual(response.json()["investigation_status"], "incomplete")

        graph = (await self.client.get(f"{API}/network", params={"active_id": case_id})).json()
        self.assertFalse(graph["meta"]["sources"]["dns"]["ok"])
        self.assertTrue(graph["meta"]["sources"]["mail"]["ok"])
        self.assertEqual(graph["meta"]["investigation_status"], "incomplete")
        self.assertEqual(graph["meta"]["cases"][0]["status"], "incomplete")
        self.assertEqual(len(graph["nodes"]), 3)

        response = await self.client.post(f"{API}/99999/sources/dns/retry")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.retry_dns.await_count, 2)

    async def test_unique_constraint_and_rollback(self):
        case_id = await self.create_case("alpha.example")

        # Проверяем защиту непосредственно в БД, даже если проверку сервиса обошли
        with self.assertRaises(InvestigationAlreadyExists):
            async with UnitOfWork(self.factory) as uow:
                existing = await uow.investigation.get_by_id(case_id)
                await uow.entity.insert_nodes([{"id": "rollback.example", "group": "root"}])
                await uow.investigation.create(existing["root_entity_id"])

        async with self.factory() as session:
            self.assertEqual(await session.scalar(select(func.count()).select_from(Investigation)), 1)
            self.assertIsNone(await session.scalar(select(Entity.id).where(Entity.value == "rollback.example")))

    async def test_concurrent_create_keeps_one_case(self):
        started = asyncio.Event()
        release = asyncio.Event()

        async def collect(domain):
            started.set()
            await asyncio.wait_for(release.wait(), timeout=10)
            return {"records": {"A": ["192.0.2.1"]}, "errors": {}}

        self.dns.side_effect = collect
        first = asyncio.create_task(self.client.post(API, json={"domain": "alpha.example"}))
        try:
            await asyncio.wait_for(started.wait(), timeout=5)
            second = await asyncio.wait_for(self.client.post(API, json={"domain": " ALPHA.EXAMPLE. "}), timeout=5)
            self.assertEqual(second.status_code, 409)
            self.assertEqual(self.dns.await_count, 1)
            cases = (await self.client.get(API)).json()
            self.assertEqual(cases[0]["status"], "incomplete")
        finally:
            release.set()
            first_response = await first
        self.assertEqual(first_response.status_code, 201)
        cases = (await self.client.get(API)).json()
        self.assertEqual(len(cases), 1)
        graph = (await self.client.get(f"{API}/{cases[0]['id']}")).json()
        self.assertEqual(len(graph["nodes"]), 2)
        self.assertEqual(len(graph["links"]), 1)

    async def test_ripe_failure_is_optional_and_retry_recovers(self):
        ripe_error = {"ok": False, "message": "RIPEstat unavailable", "ms": 5}
        with patch("services.service._enrich_with_ripe", AsyncMock(return_value=ripe_error)):
            case_id = await self.create_case("alpha.example")
            graph = (await self.client.get(f"{API}/{case_id}")).json()
            self.assertEqual(graph["meta"]["investigation_status"], "completed")
            self.assertFalse(graph["meta"]["sources"]["ripestat"]["ok"])

            self.dns.side_effect = TimeoutError("DNS unavailable")
            incomplete_id = await self.create_case("beta.example")

        graph = (await self.client.get(f"{API}/{incomplete_id}")).json()
        self.assertEqual(graph["meta"]["investigation_status"], "incomplete")
        self.assertFalse(graph["meta"]["sources"]["dns"]["ok"])
        self.assertTrue(graph["meta"]["sources"]["mail"]["ok"])

        retry = await self.client.post(f"{API}/{incomplete_id}/sources/dns/retry")
        self.assertEqual(retry.json()["investigation_status"], "completed")
        self.assertFalse(retry.json()["sources"]["ripestat"]["ok"])

    async def test_upsert_keeps_existing_details_without_duplicate_entities(self):
        async with UnitOfWork(self.factory) as uow:
            initial = await uow.entity.insert_nodes([{
                "id": "192.0.2.1", "label": "192.0.2.1", "group": "ip",
                "details": {"ASN": "AS64500", "old": "value"},
            }])
            await uow.commit()

        async with UnitOfWork(self.factory) as uow:
            updated = await uow.entity.insert_nodes([{
                "id": "192.0.2.1", "label": "192.0.2.1", "group": "ip",
                "details": {"new": "value", "old": "changed"},
            }])
            self.assertEqual(initial, updated)
            await uow.commit()

        async with self.factory() as session:
            entity = (await session.execute(select(Entity))).scalar_one()
            self.assertEqual(entity.details["details"], {"ASN": "AS64500", "old": "changed", "new": "value"})

    async def test_parallel_retries_preserve_statuses(self):
        self.dns.side_effect = TimeoutError("DNS unavailable")
        with patch("services.service.discover_mail", AsyncMock(return_value={"errors": {"TXT": "Timeout"}})):
            case_id = await self.create_case("alpha.example")

        with patch("services.retry.discover_mail", AsyncMock(return_value={})):
            responses = await asyncio.gather(
                self.client.post(f"{API}/{case_id}/sources/dns/retry"),
                self.client.post(f"{API}/{case_id}/sources/mail/retry"),
            )
        self.assertEqual([r.status_code for r in responses], [200, 200])
        latest = max((r.json() for r in responses), key=lambda r: r["run_id"])
        self.assertEqual(latest["investigation_status"], "completed")
        self.assertTrue(latest["sources"]["dns"]["ok"])
        self.assertTrue(latest["sources"]["mail"]["ok"])
        graph = (await self.client.get(f"{API}/{case_id}")).json()
        self.assertEqual(graph["meta"]["investigation_status"], "completed")

    async def test_graph_write_failure_rolls_back_but_keeps_reservation(self):
        with patch("services.repository.classes.relaRepo.RelationshipsRepo.insert_links",
                   AsyncMock(side_effect=RuntimeError("test rollback"))):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
                base_url="http://localhost:8000",
            ) as client:
                with self.assertLogs("backend.main", level="ERROR"):
                    response = await client.post(API, json={"domain": "alpha.example"})
                self.assertEqual(response.status_code, 500)

        cases = (await self.client.get(API)).json()
        self.assertEqual(len(cases), 1)
        self.assertEqual(cases[0]["status"], "incomplete")
        case_id = cases[0]["id"]
        graph = (await self.client.get(f"{API}/{case_id}")).json()
        self.assertEqual([node["id"] for node in graph["nodes"]], ["alpha.example"])
        self.assertEqual(graph["meta"]["sources"], {})
        async with self.factory() as session:
            self.assertEqual(await session.scalar(select(func.count()).select_from(Entity)), 1)
            self.assertEqual(await session.scalar(select(func.count()).select_from(DiscoveryRun)), 0)
        duplicate = await self.client.post(API, json={"domain": "alpha.example"})
        self.assertEqual(duplicate.status_code, 409)

        retry = await self.client.post(f"{API}/{case_id}/sources/dns/retry")
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(retry.json()["investigation_status"], "incomplete")

    async def test_retry_empty_successful_ct_can_finish_case(self):
        case_id = await self.create_case("alpha.example")
        with patch("services.retry.discover_subdomains", AsyncMock(return_value={
            "resolved": [], "unresolved": [],
            "source": {"ok": True, "message": None, "ms": 1},
        })):
            response = await self.client.post(f"{API}/{case_id}/sources/crt.sh/retry")
        result = response.json()
        self.assertEqual(response.status_code, 200)
        self.assertTrue(result["data"]["ok"])
        self.assertTrue(result["sources"]["probe_http"]["ok"])
        self.assertEqual(result["investigation_status"], "completed")

    async def test_shared_edges_are_grouped_by_case(self):
        self.dns.return_value = {
            "records": {},
            "nameservers": [{"host": "ns.example", "ips": ["192.0.2.1"]}],
        }
        first = await self.create_case("alpha.example")
        second = await self.create_case("beta.example")

        graph = (await self.client.get(f"{API}/network")).json()
        shared_links = [
            link for link in graph["links"]
            if link["source"] == "ns.example" and link["target"] == "192.0.2.1"
        ]
        self.assertEqual(len(shared_links), 1)
        self.assertEqual(shared_links[0]["case_ids"], sorted([first, second]))

    async def test_failed_crt_dependency_does_not_mark_http_as_successful(self):
        case_id = await self.create_case("alpha.example")
        with patch("services.retry.discover_subdomains", AsyncMock(return_value={
            "resolved": [],
            "unresolved": [],
            "source": {"ok": False, "message": "Таймаут crt.sh", "ms": 10},
        })):
            response = await self.client.post(f"{API}/{case_id}/sources/probe_http/retry")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["data"]["ok"])
        self.assertEqual(response.json()["nodes"], [])
        graph = (await self.client.get(f"{API}/{case_id}")).json()
        self.assertFalse(graph["meta"]["sources"]["probe_http"]["ok"])
        self.assertFalse(graph["meta"]["sources"]["crt.sh"]["ok"])
        self.assertEqual(graph["meta"]["investigation_status"], "incomplete")
        self.assertEqual(len(graph["nodes"]), 2)

    async def test_network_query_count_does_not_depend_on_cases(self):
        for domain in ("alpha.example", "beta.example", "gamma.example"):
            await self.create_case(domain)

        queries = []

        def capture(conn, cursor, statement, params, context, executemany):
            queries.append(statement)

        event.listen(self.engine.sync_engine, "before_cursor_execute", capture)
        try:
            response = await self.client.get(f"{API}/network")
        finally:
            event.remove(self.engine.sync_engine, "before_cursor_execute", capture)

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()["meta"]["cases"]), 3)
        self.assertEqual(len(queries), 3)


if __name__ == "__main__":
    unittest.main()
