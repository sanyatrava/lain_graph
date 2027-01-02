from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from config import config




engine = create_async_engine(config.database.url, echo=False, pool_pre_ping=True, pool_size=10, max_overflow=20)

async_session_maker = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False
)
