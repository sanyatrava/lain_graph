from datetime import datetime
from typing import Any

from sqlalchemy import TIMESTAMP, ForeignKey, Integer, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import (
    AsyncAttrs,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(AsyncAttrs, DeclarativeBase):
    pass





class Entity(Base):
    """
    Единый реестр сущностей: домены, IP, ASN, префиксы и другие объекты.
    """
    __tablename__ = "entity"
    
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
        
    
    type: Mapped[str] = mapped_column(
        doc="Тип ноды. ip, domain, asn, prefix"
    )
    
    value: Mapped[str] = mapped_column(unique=True, index=True, nullable=False, server_default="")
    
    
    details: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=True)
    
    
    created_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    updated_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())

    investigation: Mapped["Investigation"] = relationship(
        back_populates="root_entity", uselist=False
    )
    
    investigation_entity: Mapped[list["InvestigationEntity"]] = relationship(
        back_populates="entity_id_connect"
    )
    
    # entity_details_conn: Mapped["Entity_details"] = relationship(
    #     back_populates="entity_id_connection", uselist=False
    # )
    
    relationships_source: Mapped[list["Relationship"]] = relationship(
        foreign_keys="[Relationship.source_id]",
        back_populates="source_id_connect"
    )
    
    relationships_target: Mapped[list["Relationship"]] = relationship(
        foreign_keys="[Relationship.target_id]",
        back_populates="target_id_connect" 
    )



class Relationship(Base):
    """
    Связи между сущностями: RESOLVES_TO, HAS_MX, IN_PREFIX и т. д.
    """
    __tablename__ = "relationships"
    __table_args__ = (
        UniqueConstraint("source_id", "target_id", "investigation_id", "type", name="uq_rel_source_target_type"),
    )
    
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)

    investigation_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("investigations.id"), index=True
    )
    
    source_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("entity.id")
    )
        
    target_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("entity.id")
    )
    
    type: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    created_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    updated_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    meta_info: Mapped[dict[str, Any] | None]  = mapped_column(JSONB, nullable=True)

    source_id_connect: Mapped["Entity"] = relationship(
        foreign_keys=[source_id],
        back_populates="relationships_source"
    )
    
    target_id_connect: Mapped["Entity"] = relationship(
        foreign_keys=[target_id],
        back_populates="relationships_target"
    )
    
    # observations_connect: Mapped["Observation"] = relationship(
    #     back_populates="relationship_conn"
    # )
    
    

# class Observation(Base):
#     """
#     Источники, время получения и конкретные свидетельства
#     """
#     __tablename__ = "observations"
    

#     id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    
#     relationship_id: Mapped[int] = mapped_column(Integer, ForeignKey("relationships.id"))
    
#     discovery_run_id: Mapped[int] = mapped_column(Integer, ForeignKey("discovery_runs.id"))
    
#     source: Mapped[str]
    
#     observed_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now(), doc="Когда получено")
    
#     first_seen: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
#     last_seen: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
#     raw_data: Mapped[dict[str, Any]] = mapped_column(JSONB)


    
#     relationship_conn: Mapped[list["Relationship"]] = relationship(
#         back_populates="observations_connect"
#     )
    
#     discovery_run_conn: Mapped[list["DiscoveryRun"]] = relationship(
#         back_populates="observations_connect"
#     )
    
    
    
    

class Investigation(Base):
    """
    Расследования. Какой домен исследовали, когда, в каком статусе
    """

    __tablename__ = "investigations"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    
    
    root_entity_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("entity.id"), unique=True
    )

    status: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    created_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    updated_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    
    
    
    root_entity: Mapped["Entity"] = relationship(
        back_populates="investigation", uselist=False
    )
    
    invest_ent_conn: Mapped["InvestigationEntity"] = relationship(
        back_populates="invest_id_conn", uselist=False
    )
    
    discover_runs_conn: Mapped[list["DiscoveryRun"]] = relationship(
        back_populates="investigation_id_connect",
        cascade="all, delete-orphan"
    )


class InvestigationEntity(Base):
    """
    Какие сущности относятся к какому расследованию
    """
    __tablename__ = "investigation_entity"
    __table_args__ = (
        UniqueConstraint("investigation_id", "entity_id", name="uq_inv_entity"),
    )
    
    
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    

    investigation_id: Mapped[int] = mapped_column(Integer, ForeignKey("investigations.id"))
    
    entity_id: Mapped[int] = mapped_column(Integer, ForeignKey("entity.id"))
    
    discovered_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    is_root: Mapped[bool]
    
    invest_id_conn: Mapped["Investigation"] = relationship(
        back_populates="invest_ent_conn", uselist=False
    )
    
    entity_id_connect: Mapped["Entity"] = relationship(
        back_populates="investigation_entity"
    )
    
    
    



class DiscoveryRun(Base):
    """
    Отдельные запуски сбора данных
    """
    __tablename__ = "discovery_runs"

    id: Mapped[int] =   mapped_column(Integer, primary_key=True, autoincrement=True)

    investigation_id: Mapped[int] = mapped_column(Integer, ForeignKey("investigations.id"))
    
    started_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    finished_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    status: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    investigation_id_connect: Mapped["Investigation"] = relationship(
        back_populates="discover_runs_conn"
    )

    source_results_conn: Mapped[list["SourceResult"]] = relationship(
        back_populates="", 
        cascade="all, delete-orphan"
    )
    
    # observations_connect: Mapped["Observation"] = relationship(
    #     back_populates="discovery_run_conn"
    # )
    


class SourceResult(Base):
    """
    Статус каждого источника(crt.sh, ripestat, ...) в конкретном запуске
    """
    __tablename__ = "source_results"

    id: Mapped[int] =   mapped_column(Integer, primary_key=True, autoincrement=True)
    
    discovery_run_id: Mapped[int] = mapped_column(Integer, ForeignKey("discovery_runs.id"))
    
    source: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    status: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    duration_ms: Mapped[int]
    
    error_msg: Mapped[str] = mapped_column(Text)
    
    
    

# class Entity_details(Base):
#     """
#     Дополнительные данные специализированных типов сущностей
#     """
#     __tablename__ = "entity_details"
    
#     id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    
#     entity_id: Mapped[int] = mapped_column(Integer, ForeignKey("entity.id"), unique=True)
        
#     details: Mapped[dict[str, Any]] = mapped_column(JSONB)
    
#     entity_id_connection: Mapped["Entity"] = relationship(
#         back_populates="", uselist=False
#     )
    
    
    