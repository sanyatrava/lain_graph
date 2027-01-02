"""Статус дела зависит от последних результатов обязательных источников"""

from typing import Any

REQUIRED_SOURCES = ("dns", "mail", "crt.sh", "probe_http")


def calculate_investigation_status(sources: dict[str, Any]) -> str:
    # RIPEstat дополняет граф, но не мешает завершению дела при отказе
    if all(sources.get(source, {}).get("ok") is True for source in REQUIRED_SOURCES):
        return "completed"
    return "incomplete"
