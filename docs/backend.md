# Бэкенд Nodin

[К README](../README.md)

## Как устроен код

```mermaid
flowchart TD
    http["HTTP request"]
    subgraph transport["HTTP-слой"]
        app["backend/main.py<br/>FastAPI · обработчики ошибок"]
        router["backend/investigation.py<br/>CRUD · network · retry"]
        schemas["backend/schemas.py<br/>Pydantic"]
        app --> router
        schemas -.-> router
    end
    subgraph business["Сервисный слой"]
        cases["services/investigations.py<br/>CRUD · общий граф"]
        discovery["services/service.py<br/>полный сбор"]
        retry["services/retry.py<br/>повтор источника"]
        cases --> discovery
    end
    subgraph persistence["Хранение"]
        uow["UnitOfWork<br/>единая AsyncSession"]
        repositories["Repositories<br/>entity · investigation · discovery · relationships"]
        db[("PostgreSQL")]
        uow --> repositories --> db
    end
    sources["DNS · Mail · crt.sh<br/>HTTP · RIPEstat"]
    http --> app
    router --> cases
    router --> retry
    cases --> uow
    discovery --> uow
    retry --> uow
    discovery <-->|"вне транзакции"| sources
    retry <-->|"вне транзакции"| sources
```

Роутер не строит SQL запросы и не выполняет бизнес-логику - он принимает валидированные параметры и вызывает сервис

Сервис решает, какие операции нужны и когда выполнять commit

Репозитории работают с БД, но не закрывают сессию и не фиксируют транзакции самостоятельно

### Транзакции и дубликаты

1. Сначала короткая транзакция резервирует домен и дело со статусом `incomplete` - ограничение UNIQUE защищает от дубликатов даже при одновременных запросах
2. Сбор выполняется без транзакции БД, поэтому медленные внешние источники не удерживают соединение или блокировку
3. Следующая транзакция блокирует строку дела, сохраняет ноды, рёбра, запуск, результаты и общий статус - либо всё сохраняется вместе, либо всё откатывается
4. При сбое процесса остаётся незавершённое дело с корневой нодой, которое можно открыть и повторить источники

Общие сущности при вставке сортируются по ключу, чтобы разные дела брали блокировки в одном порядке и уменьшали вероятность взаимных блокировок

Массовый UPSERT разбит на порции по 1000 записей внутри одной транзакции - при повторном сборе новые свойства сущности дополняют уже сохранённые, а не стирают их

Сбор данных из внешних источников выполняется вне открытой транзакции

### Как создаётся расследование

```mermaid
sequenceDiagram
    actor UI as Клиент
    participant API as FastAPI
    participant S as Investigation service
    participant DB as PostgreSQL
    participant EXT as Внешние источники

    UI->>API: POST /api/investigations
    API->>S: Валидированный домен
    S->>DB: Резервирование домена и дела (UNIQUE)
    alt Дубликат
        DB-->>S: Конфликт
        S-->>API: InvestigationAlreadyExists
        API-->>UI: 409 Conflict
    else Новое дело
        DB-->>S: COMMIT, id дела, incomplete
        par Независимые источники
            S->>EXT: DNS
            EXT-->>S: DNS-результат
        and Mail
            S->>EXT: MX и SPF
            EXT-->>S: Почтовые данные
        and Certificate Transparency
            S->>EXT: crt.sh
            EXT-->>S: Список поддоменов
        end
        par Обогащение
            S->>EXT: RIPEstat по IP
            EXT-->>S: Префиксы и ASN
        and HTTP-проверки
            S->>EXT: Проверка найденных хостов
            EXT-->>S: Результаты HTTP
        end
        S->>DB: Блокировка дела, UPSERT сущностей и рёбер
        S->>DB: Сохранение запуска, результатов и статуса
        DB-->>S: COMMIT
        S-->>API: nodes, links, meta
        API-->>UI: 201 Created
    end
```

Внешние ошибки не требуют повторять весь сбор - если обязательный источник не ответил, `incomplete` позволяет вернуться к сохранённому делу и повторить его отдельно

## API

Swagger UI - [localhost:8000/docs](http://localhost:8000/docs)

OpenAPI JSON - [localhost:8000/openapi.json](http://localhost:8000/openapi.json)

| Метод | Путь | Результат |
| --- | --- | --- |
| POST | `/api/investigations` | Новое дело и граф, 201 |
| GET | `/api/investigations` | Список сохранённых дел, 200 |
| GET | `/api/investigations/{id}` | Граф, метаданные дела и статусы источников, 200 |
| PATCH | `/api/investigations/{id}` | Изменение названия или заметок, 200 |
| DELETE | `/api/investigations/{id}` | Удаление дела, 204 без тела |
| GET | `/api/investigations/network` | Общий граф сохранённых дел, 200 |
| POST | `/api/investigations/{id}/sources/{source}/retry` | Дополнение графа и статус источника, 200 |

`404` - дело не существует

`409` - расследование этого домена уже есть

`422` - неверный домен, id, источник или тело запроса

`500` - неожиданная ошибка сервера, подробности остаются в логах

Если внешний источник не ответил при повторном запросе, успешный HTTP ответ с `data.ok=false` означает, что сама попытка была обработана и её ошибка записана в историю

### Примеры

Создать дело

```bash
curl -X POST http://localhost:8000/api/investigations \
  -H 'Content-Type: application/json' \
  -d '{"domain":"example.com"}'
```

Ответ содержит `meta.investigation_id` - подставь полученный id в следующие команды вместо 1

Изменить название дела и заметки

```bash
curl -X PATCH http://localhost:8000/api/investigations/1 \
  -H 'Content-Type: application/json' \
  -d '{"title":"Дело 001","notes":"Проверить общие сети"}'
```

PATCH меняет только переданные поля - `{"notes":null}` очистит заметки, но оставит название как было

Смена корневого домена не поддерживается, поскольку другой домен является новым расследованием

Повторить один источник

```bash
curl -X POST http://localhost:8000/api/investigations/1/sources/dns/retry
```

Поддерживаемые значения source - `dns`, `mail`, `crt.sh`, `probe_http`, `ripestat`

Домен определяется по id дела на сервере

### Статус расследования

- `completed` - последние результаты `dns`, `mail`, `crt.sh` и `probe_http` успешны
- `incomplete` - хотя бы один обязательный результат отсутствует или содержит ошибку
- RIPEstat необязательный - его результат сохраняется в истории, не влияет на статус дела
- Отсутствие DNS-записи или пустой корректный ответ crt.sh не являются ошибкой источника

Повтор crt.sh или HTTP-проверки обновляет оба результата, поскольку HTTP зависит от списка поддоменов из crt.sh

Ответ повтора также содержит `investigation_status`, `run_id` и `sources` с последним результатом каждого источника

Статус пересчитывается в транзакции под блокировкой дела - параллельные повторы не теряют результаты друг друга

Получить общий граф и статусы выбранного расследования

```bash
curl 'http://localhost:8000/api/investigations/network?active_id=1'
```

Удалить дело

```bash
curl -X DELETE http://localhost:8000/api/investigations/1
```

## Модель данных

```mermaid
erDiagram
    ENTITY ||--o| INVESTIGATIONS : root
    ENTITY ||--o{ INVESTIGATION_ENTITY : member
    INVESTIGATIONS ||--o{ INVESTIGATION_ENTITY : contains
    INVESTIGATIONS ||--o{ RELATIONSHIPS : owns
    ENTITY ||--o{ RELATIONSHIPS : source
    ENTITY ||--o{ RELATIONSHIPS : target
    INVESTIGATIONS ||--o{ DISCOVERY_RUNS : runs
    DISCOVERY_RUNS ||--o{ SOURCE_RESULTS : records

    ENTITY {
        int id PK
        string type
        string value UK
        jsonb details
    }
    INVESTIGATIONS {
        int id PK
        int root_entity_id FK, UK
        text title
        text notes
        string status
    }
    INVESTIGATION_ENTITY {
        int id PK
        int investigation_id FK
        int entity_id FK
        bool is_root
    }
    RELATIONSHIPS {
        int id PK
        int investigation_id FK
        int source_id FK
        int target_id FK
        string type
        jsonb meta_info
    }
    DISCOVERY_RUNS {
        int id PK
        int investigation_id FK
        datetime started_at
        datetime finished_at
        string status
    }
    SOURCE_RESULTS {
        int id PK
        int discovery_run_id FK
        string source
        string status
        int duration_ms
        text error_msg
    }
```

На схеме показаны основные поля таблиц, без служебных дат создания и обновления

- `entity.value` - уникальный идентификатор сущности в общем реестре
- `investigations.root_entity_id` - один корневой домен на одно дело
- `investigation_entity` - уникальная пара `investigation_id, entity_id`
- `relationships` - уникальное сочетание `source_id, target_id, investigation_id, type`
- `discovery_runs` и `source_results` - история сборов и повторов, а не только текущий статус

## Почему сетевой граф работает

Entity - общий реестр уникальных сущностей

InvestigationEntity - принадлежность сущности конкретному делу

Relationship - связь между сущностями в рамках дела

В общем графе поле `case_ids` содержит список id дел, связанных с нодой или ребром

SQL делает одну выборку сущностей и одну выборку рёбер, `array_agg` собирает id дел, поэтому не нужно загружать каждое дело отдельным запросом

Дополнительно выполняется выборка списка дел и, если указан active_id, статусов источников этого дела

Совпадение сущностей используется как зацепка, но не доказывает общего владельца доменов

## Удаление и миграции

Удаляется только выбранное дело, его связи, привязки и история запусков

Записи общего реестра Entity не удаляются, поскольку могут относиться к другим делам - автоматическую очистку несвязанных сущностей можно добавить отдельно

Миграции добавляют поля title и notes и пересчитывают статус существующих дел по последним сохранённым результатам, не удаляя граф и историю

При запуске бэкенда через Docker Compose миграция применится автоматически

Если PostgreSQL запущен отдельно и параметры подключения настроены, запускай Alembic из корня проекта

```bash
uv run alembic upgrade head
```

Для базы внутри Compose (порт БД не публикуется) используй

```bash
docker compose exec backend uv run alembic current
```

Старые GET маршруты `/api/dns-graph` и `/api/retry/{source}` удалены, поскольку они изменяли БД через GET - фронтенд использует новые POST маршруты

Добавление заголовков и заметок, а также удаление пока доступны непосредственно через API и Swagger - интерфейс графа не менялся

## Тесты

Тесты валидации и контракта API

```bash
uv sync --frozen
uv run python -m unittest discover -s tests -v
```

Для интеграционных тестов создай отдельную тестовую базу PostgreSQL и передай строку подключения

```bash
NODIN_TEST_DATABASE_URL='postgresql+asyncpg://postgres:postgres@localhost:5432/nodin_test' \
uv run python -m unittest discover -s tests -v
```

У пользователя тестовой БД должно быть разрешение CREATE SCHEMA - тесты создают и удаляют собственную временную схему, не трогая таблицы приложения

Внешние DNS и HTTP источники подменяются моками, тесты проверяют SQL, транзакции и HTTP API без зависимости от ответов внешних сервисов

Без переменной окружения интеграционные тесты пропускаются
