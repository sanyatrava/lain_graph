"""
Обогащение IP-адресов данными RIPEstat.

Цепочка: IP -> префикс (network-info) -> по каждому уникальному префиксу
  prefix-overview (кто владеет, анонсируется ли), geoloc (где физически),
  abuse-contact-finder (контакт) -> по каждому ASN asn-neighbours (апстримы)
  и as-overview (название организации).

Ключевая экономия: запросы делаются по УНИКАЛЬНЫМ префиксам и ASN, а не по каждому IP.
У github.com 18 адресов лежат в нескольких подсетях, поэтому запросов получается в разы меньше.
"""

import asyncio
import time
from typing import Any, Callable

import httpx
from rich.console import Console

console = Console()

RIPE_BASE = "https://stat.ripe.net/data"
SOURCEAPP = "diplome-dns-graph"  # RIPEstat просит указывать название приложения

CONCURRENCY = 8  # одновременных запросов к RIPEstat
CACHE_TTL = 3600  # секунд, повторный скан того же домена идёт из кэша
UPSTREAMS_PER_ASN = 3  # сколько апстримов показывать у каждой ASN
MAX_ASNS = 10  # потолок по числу ASN, чтобы граф не разрастался

_cache: dict[str, tuple[float, Any]] = {}


class RipeClient:
    """Общий клиент: лимит параллелизма, кэш, один повтор и сбор ошибок."""

    def __init__(self, http: httpx.AsyncClient):
        self.http = http
        self.sem = asyncio.Semaphore(CONCURRENCY)
        self.errors: list[str] = []
        self.calls = 0

    async def get(self, endpoint: str, resource: str) -> dict | None:
        key = f"{endpoint}|{resource}"
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < CACHE_TTL:
            return hit[1]

        url = f"{RIPE_BASE}/{endpoint}/data.json"
        params = {"resource": resource, "sourceapp": SOURCEAPP}
        last = ""

        async with self.sem:
            for attempt in range(2):
                try:
                    self.calls += 1
                    resp = await self.http.get(url, params=params)
                    if resp.status_code == 200:
                        data = resp.json().get("data") or {}
                        _cache[key] = (time.time(), data)
                        return data
                    last = f"HTTP {resp.status_code}"
                    if resp.status_code not in (429, 500, 502, 503, 504):
                        break
                except (httpx.TimeoutException, httpx.TransportError) as e:
                    last = type(e).__name__
                except Exception as e:
                    last = f"{type(e).__name__}: {e}"
                    break
                await asyncio.sleep(0.5)

        self.errors.append(f"{endpoint} {resource}: {last}")
        return None


# ───────────────────────── отдельные ручки ─────────────────────────


async def fetch_network_info(rc: RipeClient, ip: str) -> dict:
    """IP -> объявленный префикс и ASN. Нужен, чтобы получить префикс."""
    data = await rc.get("network-info", ip)
    if not data:
        return {}
    return {
        "prefix": data.get("prefix") or "",
        "asns": [str(a) for a in data.get("asns", [])],
    }


async def fetch_prefix_info(rc: RipeClient, prefix: str) -> dict:
    """Владелец префикса, анонсируется ли он, соседние префиксы."""
    data = await rc.get("prefix-overview", prefix)
    if not data:
        return {}
    return {
        "announced": bool(data.get("announced")),
        "asns": [
            {"asn": str(a.get("asn")), "holder": a.get("holder") or ""}
            for a in data.get("asns", [])
        ],
        "related": (data.get("related_prefixes") or [])[:6],
        "block": (data.get("block") or {}).get("name", ""),
    }


async def fetch_geoloc(rc: RipeClient, prefix: str) -> list[dict]:
    """Где физически находится сеть (страна, город, координаты)."""
    data = await rc.get("geoloc", prefix)
    out: list[dict] = []
    seen: set[tuple] = set()
    for res in (data or {}).get("located_resources", []):
        for loc in res.get("locations", []):
            key = (loc.get("country"), loc.get("city"))
            if key in seen:
                continue
            seen.add(key)
            out.append(
                {
                    "country": loc.get("country") or "",
                    "city": loc.get("city") or "",
                    "lat": loc.get("latitude"),
                    "lon": loc.get("longitude"),
                    "covered": loc.get("covered_percentage"),
                }
            )
    return out[:5]


async def fetch_contacts(rc: RipeClient, prefix: str) -> dict:
    """Abuse-контакты и регистратор (RIR)."""
    data = await rc.get("abuse-contact-finder", prefix)
    return {
        "emails": (data or {}).get("abuse_contacts", []),
        "rir": (data or {}).get("authoritative_rir", ""),
    }


async def fetch_asn_neighbours(rc: RipeClient, asn: str) -> dict:
    """
    Связи между провайдерами.
    ВАЖНО: ручка принимает ASN (AS36459).
    type == "left" это соседи ближе к сборщикам маршрутов, то есть апстримы.
    """
    data = await rc.get("asn-neighbours", f"AS{asn}")
    if not data:
        return {}
    neighbours = data.get("neighbours", [])
    up = sorted(
        (n for n in neighbours if n.get("type") == "left"),
        key=lambda n: n.get("power", 0),
        reverse=True,
    )
    counts = data.get("neighbour_counts", {})
    return {
        "upstreams": [str(n["asn"]) for n in up[:UPSTREAMS_PER_ASN]],
        "up_total": counts.get("left", len(up)),
        "down_total": counts.get("right", 0),
    }


async def fetch_as_holder(rc: RipeClient, asn: str) -> str:
    """Название организации по ASN."""
    data = await rc.get("as-overview", f"AS{asn}")
    return (data or {}).get("holder", "") or ""


# ───────────────────────── сборка ─────────────────────────


async def enrich_ips(ips: list[str]) -> dict:
    """
    Возвращает чистые данные без привязки к графу:
    {
      "ips":      {ip: {"prefix": "...", "asns": ["36459"]}},
      "prefixes": {prefix: {"overview": {...}, "geo": [...], "contacts": {...}}},
      "asns":     {asn: {"holder": "...", "upstreams": [...], "up_total": n, "down_total": n}},
      "holders":  {asn: "название"},   # в том числе для апстримов
      "errors": [...], "calls": n, "ms": n
    }
    """
    t0 = time.perf_counter()
    result: dict = {
        "ips": {},
        "prefixes": {},
        "asns": {},
        "holders": {},
        "errors": [],
        "calls": 0,
        "ms": 0,
    }
    ips = list(dict.fromkeys(ips))
    if not ips:
        return result

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(8.0, connect=3.0),
        headers={"User-Agent": "Nodin/1.0"},
        limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
    ) as http:
        rc = RipeClient(http)

        # 1. IP -> префикс
        infos = await asyncio.gather(*(fetch_network_info(rc, ip) for ip in ips))
        result["ips"] = {ip: i for ip, i in zip(ips, infos) if i.get("prefix")}
        prefixes = sorted({i["prefix"] for i in result["ips"].values()})

        # 2. По каждому уникальному префиксу: владелец, геолокация, контакты
        async def prefix_bundle(p: str):
            overview, geo, contacts = await asyncio.gather(
                fetch_prefix_info(rc, p),
                fetch_geoloc(rc, p),
                fetch_contacts(rc, p),
            )
            return p, {"overview": overview, "geo": geo, "contacts": contacts}

        for p, bundle in await asyncio.gather(*(prefix_bundle(p) for p in prefixes)):
            result["prefixes"][p] = bundle

        # 3. Собираем ASN и их названия
        holders: dict[str, str] = {}
        asn_order: list[str] = []
        for i in result["ips"].values():
            asn_order += i.get("asns", [])
        for b in result["prefixes"].values():
            for a in b["overview"].get("asns", []):
                holders[a["asn"]] = a["holder"]
                asn_order.append(a["asn"])
        asns = list(dict.fromkeys(asn_order))[:MAX_ASNS]

        # 4. По каждой ASN: апстримы
        async def asn_bundle(asn: str):
            return asn, await fetch_asn_neighbours(rc, asn)

        neighbours = dict(await asyncio.gather(*(asn_bundle(a) for a in asns)))

        # 5. Названия организаций для апстримов и для ASN без названия
        need_names = {u for n in neighbours.values() for u in n.get("upstreams", [])}
        need_names |= {a for a in asns if not holders.get(a)}
        need_names = {a for a in need_names if not holders.get(a)}
        names = await asyncio.gather(*(fetch_as_holder(rc, a) for a in need_names))
        holders.update(dict(zip(need_names, names)))

        result["holders"] = holders
        result["asns"] = {
            a: {"holder": holders.get(a, ""), **neighbours.get(a, {})} for a in asns
        }
        result["errors"] = rc.errors
        result["calls"] = rc.calls

    result["ms"] = int((time.perf_counter() - t0) * 1000)
    return result


def build_ip_graph(
    data: dict,
    add_node: Callable,
    add_link: Callable,
    update_node: Callable,
) -> None:
    """
    Превращает данные RIPEstat в узлы и связи графа:

      IP --Prefix--> Префикс --ASN--> ASN --Upstream--> ASN (апстрим)
                         \\--Geo--> Локация

    Подробности (контакты, регистратор, координаты и т.д.) кладутся в `details`,
    фронт показывает их в панели справа.
    """
    holders: dict[str, str] = data.get("holders", {})

    def short(holder: str) -> str:
        return holder.split(" - ", 1)[-1].strip() if holder else ""

    def asn_label(asn: str) -> str:
        return f"AS{asn} {short(holders.get(asn, ''))}".strip()

    def ensure_asn(asn: str, extra: dict | None = None) -> str:
        node_id = f"asn:{asn}"
        holder = holders.get(asn, "")
        details = {"ASN": f"AS{asn}", "Организация": holder or "N/A"}
        if extra:
            details.update(extra)
        add_node(
            node_id,
            asn_label(asn),
            group="asn",
            title=f"Автономная система AS{asn}: {holder or 'владелец не определён'}",
            details=details,
        )
        return node_id

    # 1. Основные ASN (с количеством соседей)
    for asn, a in data.get("asns", {}).items():
        extra = {}
        if "up_total" in a:
            extra["Апстримов (всего)"] = str(a["up_total"])
            extra["Даунстримов (всего)"] = str(a.get("down_total", "N/A"))
        ensure_asn(asn, extra)

    # 2. Апстримы
    for asn, a in data.get("asns", {}).items():
        for up in a.get("upstreams", []):
            ensure_asn(up)
            add_link(f"asn:{asn}", f"asn:{up}", "Upstream")

    # какие ASN относятся к какому префиксу
    prefix_asns: dict[str, list[str]] = {}
    for info in data.get("ips", {}).values():
        prefix_asns.setdefault(info["prefix"], []).extend(info.get("asns", []))

    # 3. Префиксы, их ASN и локации
    for prefix, bundle in data.get("prefixes", {}).items():
        ov = bundle.get("overview", {})
        geo = bundle.get("geo", [])
        contacts = bundle.get("contacts", {})
        pid = f"prefix:{prefix}"

        asns = list(
            dict.fromkeys(
                [a["asn"] for a in ov.get("asns", [])] + prefix_asns.get(prefix, [])
            )
        )

        details = {
            "Префикс": prefix,
            "Анонсируется": "да" if ov.get("announced") else "нет",
        }
        if asns:
            details["Организация"] = ", ".join(asn_label(a) for a in asns)
        if contacts.get("emails"):
            details["Abuse-контакт"] = ", ".join(contacts["emails"])
        if contacts.get("rir"):
            details["Регистратор (RIR)"] = contacts["rir"].upper()
        if ov.get("related"):
            details["Связанные префиксы"] = ", ".join(ov["related"])
        if ov.get("block"):
            details["Блок"] = ov["block"]

        add_node(
            pid,
            prefix,
            group="prefix",
            title=f"Сеть {prefix}: блок адресов, который провайдер объявляет в интернете.",
            details=details,
        )

        for asn in asns:
            ensure_asn(asn)
            add_link(pid, f"asn:{asn}", "ASN")

        for loc in geo:
            cc, city = loc["country"], loc["city"]
            label = f"{city}, {cc}" if city and cc else (city or cc or "Неизвестно")
            gdetails = {"Страна": cc or "N/A", "Город": city or "N/A"}
            if loc.get("lat") is not None and loc.get("lon") is not None:
                gdetails["Координаты"] = f"{loc['lat']}, {loc['lon']}"
            add_node(
                f"geo:{cc}:{city}",
                label,
                group="geo",
                title=f"Предполагаемое расположение сети: {label}",
                details=gdetails,
            )
            add_link(pid, f"geo:{cc}:{city}", "Geo")

    # 4. IP -> префикс, и сводка в details самого IP
    for ip, info in data.get("ips", {}).items():
        prefix = info["prefix"]
        add_link(ip, f"prefix:{prefix}", "Prefix")

        summary = {"Префикс": prefix}
        if info.get("asns"):
            summary["ASN"] = ", ".join(asn_label(a) for a in info["asns"])
        geo = data.get("prefixes", {}).get(prefix, {}).get("geo", [])
        if geo:
            summary["Расположение"] = "; ".join(
                f"{g['city']}, {g['country']}" if g["city"] else g["country"]
                for g in geo
            )
        update_node(ip, summary)