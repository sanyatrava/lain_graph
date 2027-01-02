from typing import Annotated, Literal

from fastapi import APIRouter, Path, Query, status

from backend.schemas import (
    ErrorResponse,
    GraphResponse,
    InvestigationRead,
    InvestigationStart,
    InvestigationUpdate,
    RetryResponse,
    InvestigationRunRead,
    ReverseSearchResponse,
)
from services import investigations
from services.retry import Source, retry_source as retry_investigation_source


router = APIRouter(prefix="/investigations", tags=["Investigations"])

InvestigationId = Annotated[int, Path(gt=0, description="ID сохранённого расследования")]
NOT_FOUND = {404: {"model": ErrorResponse, "description": "Расследование не найдено"}}
CONFLICT = {409: {"model": ErrorResponse, "description": "Расследование для домена уже существует"}}


# Роутер отвечает только за HTTP, валидацию и документацию Swagger
@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=GraphResponse,
    response_model_exclude_none=True,
    responses=CONFLICT,
    summary="Создать расследование",
)
async def start_investigation(payload: InvestigationStart):
    """
    Запускает сбор DNS, почтовых записей, сертификатов и сетевых данных,
    сохраняет новое дело и возвращает граф со статусами источников

    Дело сразу резервируется со статусом incomplete, повторный запрос возвращает 409
    Завершение требует успеха DNS, mail, crt.sh и probe_http, RIPEstat необязательный
    """
    return await investigations.start_investigation(payload.domain)


@router.get(
    "",
    response_model=list[InvestigationRead],
    summary="Получить список расследований",
)
async def get_all_investigations():
    """Возвращает сохранённые дела, их домены, метаданные и количество сущностей"""
    return await investigations.list_investigations()


@router.get(
    "/reverse-search",
    response_model=ReverseSearchResponse,
    summary="Найти дела по организации или email",
)
async def reverse_search(
    kind: Annotated[Literal["org", "email"], Query(description="Тип регистрационной зацепки")],
    value: Annotated[str, Query(min_length=3, max_length=320, description="Организация или email")],
):
    """Ищет все сохранённые дела, в графах которых встречается организация или контакт"""
    return await investigations.reverse_search(kind, value)


# Статичный маршрут /network объявляем раньше /{investigation_id},
# иначе FastAPI может принять слово network за id расследования
@router.get(
    "/network",
    response_model=GraphResponse,
    response_model_exclude_none=True,
    responses=NOT_FOUND,
    summary="Получить общий граф расследований",
)
async def get_investigation_network(
    active_id: Annotated[int | None, Query(gt=0, description="Активное дело для отображения его статусов")] = None,
):
    """
    Возвращает единый граф всех сохранённых дел без дублирования сущностей

    case_ids показывают принадлежность нод и рёбер к расследованиям
    active_id добавляет статусы источников выбранного дела, но не фильтрует общий граф
    """
    return await investigations.get_network(active_id)


@router.get(
    "/{investigation_id}",
    response_model=GraphResponse,
    response_model_exclude_none=True,
    responses=NOT_FOUND,
    summary="Получить расследование",
)
async def get_investigation(investigation_id: InvestigationId):
    """Возвращает граф одного дела, его метаданные и последние статусы источников"""
    return await investigations.get_investigation(investigation_id)


@router.get(
    "/{investigation_id}/runs",
    response_model=list[InvestigationRunRead],
    responses=NOT_FOUND,
    summary="Получить историю запусков",
)
async def get_investigation_runs(investigation_id: InvestigationId):
    """Возвращает запуски сбора и статусы источников по каждому запуску"""
    return await investigations.list_runs(investigation_id)


@router.patch(
    "/{investigation_id}",
    response_model=InvestigationRead,
    responses=NOT_FOUND,
    summary="Изменить расследование",
)
async def update_investigation(investigation_id: InvestigationId, payload: InvestigationUpdate):
    """
    Изменяет название или заметки дела без повторного сбора данных

    Можно передать только одно поле или оба, null очищает значение
    Корневой домен не изменяется - для другого домена создаётся новое дело
    """
    # exclude_unset отличает отсутствующее поле от null, который очищает значение
    return await investigations.update_investigation(investigation_id, payload.model_dump(exclude_unset=True))


@router.delete(
    "/{investigation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=NOT_FOUND,
    summary="Удалить расследование",
)
async def delete_investigation(investigation_id: InvestigationId) -> None:
    """
    Удаляет дело, его рёбра, принадлежность сущностей и историю сбора

    Общие сущности и данные других расследований остаются в БД
    """
    await investigations.delete_investigation(investigation_id)


@router.post(
    "/{investigation_id}/sources/{source}/retry",
    response_model=RetryResponse,
    response_model_exclude_none=True,
    responses=NOT_FOUND,
    summary="Повторить запрос к источнику",
)
async def retry_source(investigation_id: InvestigationId, source: Source):
    """
    Повторяет сбор одного источника и дополняет сохранённый граф

    Домен определяется по id дела, независимо от значения на клиенте
    При отказе внешнего источника возвращает data.ok=false и сохраняет статус попытки
    HTTP-проверка зависит от данных crt.sh - записываются оба результата
    Возвращает обновлённый статус дела, последние статусы всех источников и id запуска
    """
    return await retry_investigation_source(investigation_id, source)
