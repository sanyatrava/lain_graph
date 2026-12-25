
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from config import config




engine = create_async_engine(config.database.url, echo=True, pool_size=10, max_overflow=20)

async_session_maker = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False
)

# def connection(method):
#     @wraps(method)
#     async def wrapper(*args, **kwargs):
#         async with async_session_maker() as session:
#             try:
#                 result = await method(*args, session=session, **kwargs)
#                 await session.commit()  # Фиксируем изменения, если все прошло без ошибок
#                 return result
#             except Exception as e:
#                 await session.rollback()  # Откатываем при любой ошибке
#                 raise e

#     return wrapper


