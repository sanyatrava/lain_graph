import unittest
from unittest.mock import AsyncMock, patch

import dns.exception
import dns.resolver

from config import DatabaseSettings
from services.crtsh import discover_subdomains
from services.graph import GraphBuilder
from services.investigation_status import calculate_investigation_status
from services.mail import discover_mail
from services.resolver import query_records, resolve_ip_addresses
from services.service import _enrich_with_http_probe
from services.http_probe import _is_public_address
from sqlalchemy.engine import make_url


class SourceTests(unittest.IsolatedAsyncioTestCase):
    async def test_dns_absence_vs_failure(self):
        resolver = AsyncMock()
        for error in (dns.resolver.NoAnswer(), dns.resolver.NXDOMAIN()):
            resolver.resolve.side_effect = error
            self.assertEqual(await query_records("example.com", "A", resolver), [])
        resolver.resolve.side_effect = dns.exception.Timeout()
        with self.assertRaises(dns.exception.Timeout):
            await query_records("example.com", "A", resolver)

    async def test_partial_dns_addresses(self):
        errors = {}
        with patch("services.resolver.query_records", AsyncMock(side_effect=[["192.0.2.1"], TimeoutError()])):
            addresses = await resolve_ip_addresses("ns.example", AsyncMock(), errors)
        self.assertEqual(addresses, ["192.0.2.1"])
        self.assertIn("ns.example AAAA", errors)

    async def test_mail_retains_partial_records(self):
        with patch("services.mail.query_records", AsyncMock(side_effect=[TimeoutError(), ['"v=spf1 -all"']])):
            result = await discover_mail("example.com")
        self.assertIn("MX", result["errors"])
        self.assertEqual(len(result["spf"]), 1)

    async def test_crtsh_invalid_json_is_failure_even_on_http_200(self):
        with patch("services.crtsh.fetch_crtsh", AsyncMock(return_value=([], 200, 10, "Invalid JSON"))):
            result = await discover_subdomains("example.com")
        self.assertFalse(result["source"]["ok"])
        status = await _enrich_with_http_probe(GraphBuilder(), "example.com", result)
        self.assertFalse(status["ok"])

    async def test_crtsh_partial_dns_failure(self):
        with patch("services.crtsh.fetch_crtsh", AsyncMock(return_value=(
            [{"name_value": "sub.example.com", "not_after": "2099-01-01"}], 200, 10, "",
        ))), patch("services.crtsh.check_hostnames", AsyncMock(return_value=[
            {"hostname": "sub.example.com", "dns_status": "resolved", "addresses": ["192.0.2.1"],
             "errors": {"AAAA": "Timeout"}},
        ])):
            result = await discover_subdomains("example.com")
        self.assertFalse(result["source"]["ok"])
        self.assertEqual(result["resolved"][0]["ips"], ["192.0.2.1"])

    def test_completion_requires_all_mandatory_sources(self):
        sources = {source: {"ok": True} for source in ("dns", "mail", "crt.sh", "probe_http")}
        sources["ripestat"] = {"ok": False}
        self.assertEqual(calculate_investigation_status(sources), "completed")
        sources.pop("mail")
        self.assertEqual(calculate_investigation_status(sources), "incomplete")

    def test_http_probe_rejects_non_public_addresses(self):
        self.assertTrue(_is_public_address("8.8.8.8"))
        for address in ("127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.1.1"):
            with self.subTest(address=address):
                self.assertFalse(_is_public_address(address))

    def test_database_url_escapes_password(self):
        password = "p%a:ss@word/!"
        settings = DatabaseSettings(password=password)
        self.assertEqual(make_url(settings.url).password, password)
