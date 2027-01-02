import re
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class InvestigationStart(BaseModel):
    model_config = ConfigDict(extra="forbid")

    domain: str = Field(description="Домен без протокола, порта или пути", examples=["example.com"])

    @field_validator("domain")
    @classmethod
    def normalize_domain(cls, value: str) -> str:
        # IDNA позволяет хранить русскоязычные домены в том же формате, что и DNS
        domain = value.strip().lower().removesuffix(".")
        try:
            domain = domain.encode("idna").decode("ascii").lower()
        except UnicodeError:
            raise ValueError("Укажи корректный домен") from None

        labels = domain.split(".")
        valid_label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
        if (
            len(domain) > 253
            or len(labels) < 2
            or labels[-1].isdigit()
            or not all(re.fullmatch(valid_label, label) for label in labels)
        ):
            raise ValueError("Укажи корректный домен без протокола и пути")
        return domain


class InvestigationUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str | None = Field(default=None, max_length=120, description="Название дела, null для очистки")
    notes: str | None = Field(default=None, max_length=4000, description="Заметки к делу, null для очистки")

    @model_validator(mode="after")
    def check_fields(self):
        if not self.model_fields_set:
            raise ValueError("Укажи хотя бы одно изменяемое поле")
        return self


class InvestigationRead(BaseModel):
    id: int
    root_entity_id: int
    root_entity_value: str
    status: str
    title: str | None = None
    notes: str | None = None
    created_at: datetime
    updated_at: datetime
    entities_count: int


class NetworkCase(BaseModel):
    id: int
    domain: str
    status: str
    title: str | None = None
    created_at: datetime
    updated_at: datetime
    entities_count: int


class GraphNode(BaseModel):
    # details зависит от источника и может содержать дополнительные свойства
    model_config = ConfigDict(extra="allow")

    id: str
    label: str
    group: str
    title: str | None = None
    description: str | None = None
    details: dict[str, Any] | None = None
    case_ids: list[int] | None = None


class GraphLink(BaseModel):
    model_config = ConfigDict(extra="allow")

    source: str
    target: str
    label: str
    case_ids: list[int] | None = None
    meta_info: dict[str, Any] | None = None


class SourceStatus(BaseModel):
    model_config = ConfigDict(extra="allow")

    ok: bool
    message: str | None = None
    ms: int | None = None


class GraphCounts(BaseModel):
    entities: int
    relationships: int
    ips: int = 0


class GraphMeta(BaseModel):
    investigation_status: str | None = None
    investigation_id: int | None = None
    run_id: int | None = None
    source: str | None = None
    sources: dict[str, SourceStatus] = Field(default_factory=dict)
    counts: GraphCounts
    network: bool | None = None
    cases: list[NetworkCase] | None = None
    investigation: InvestigationRead | None = None


class GraphResponse(BaseModel):
    nodes: list[GraphNode]
    links: list[GraphLink]
    meta: GraphMeta


class RetryResponse(BaseModel):
    investigation_status: str
    run_id: int
    sources: dict[str, SourceStatus]
    nodes: list[GraphNode]
    links: list[GraphLink]
    data: SourceStatus
    probe: SourceStatus | None = None


class InvestigationRunRead(BaseModel):
    id: int
    status: str
    started_at: datetime
    finished_at: datetime | None = None
    sources: dict[str, SourceStatus] = Field(default_factory=dict)


class ReverseSearchResponse(BaseModel):
    query: str
    kind: str
    cases: list[InvestigationRead] = Field(default_factory=list)
    evidence: list[GraphNode] = Field(default_factory=list)


class ErrorResponse(BaseModel):
    detail: str
