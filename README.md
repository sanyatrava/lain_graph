<div align="center">

<img src="docs/assets/nodin-banner.svg" alt="NODIN - Follow the evidence" width="100%">

**Из домена - в карту инфраструктуры**

Nodin - локальное рабочее пространство для OSINT-расследований, анализа сетевых связей и поиска общих сущностей между доменами

![Python 3.13](https://img.shields.io/badge/Python-3.13-263b50?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-263b50?style=flat-square&logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React-18-263b50?style=flat-square&logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-263b50?style=flat-square&logo=docker&logoColor=white)

[Установка](#установка) &nbsp;·&nbsp; [Демо](#демо) &nbsp;·&nbsp; [Возможности](#возможности) &nbsp;·&nbsp; [Архитектура](#архитектура) &nbsp;·&nbsp; [API](#api) &nbsp;·&nbsp; [English](docs/README.eng.md)

</div>

## Установка

Для запуска нужны только [Git](https://git-scm.com/downloads) и [Docker с Compose](https://docs.docker.com/compose/install/)

### Linux

Открой терминал и выполни

```bash
git clone https://github.com/sanyatrava/Nodin.git nodin
cd nodin
docker compose up -d --build
```

### Windows

Установи и запусти [Docker Desktop](https://www.docker.com/products/docker-desktop/) с поддержкой WSL 2, затем открой PowerShell и выполни

```powershell
git clone https://github.com/sanyatrava/Nodin.git nodin
cd nodin
docker compose up -d --build
```

После запуска открой приложение в браузере

**[Открыть Nodin - localhost:3000](http://localhost:3000)**

API-ключи, регистрация и дополнительная настройка не требуются

Для остановки приложения без удаления сохранённых расследований

```bash
docker compose down
```

[Настройка, обновление, резервные копии и устранение ошибок](docs/setup.md)

## Демо

<div align="center">

<img src="docs/assets/demo-graph.webp" alt="Статический рендер радиального демо-графа atlas.example и relay.example с общими сущностями и красными нитями" width="100%">

<sub>Статический рендер учебного графа в режиме облаков - без панелей интерфейса</sub>

</div>

Нажми **Открыть демо-расследование**, чтобы изучить приложение на вымышленных данных без запросов к реальным доменам

- `atlas.example` и `relay.example` пересекаются по IP, префиксу, ASN, организации, контакту и DNS-серверу
- `vault.example` связан с Relay через другую сеть, `archive.example` изолирован
- На доске дел можно выбрать красную нить, увидеть общие сущности и перейти к ним в графе
- В демо Atlas один из обязательных источников не ответил - повтори его, чтобы увидеть, как граф дополняется, а статус дела меняется

Чтобы начать своё расследование, введи разрешённый для проверки домен и нажми **Начать**

## Возможности

| | |
| :--- | :--- |
| **Расследования** | Отдельные сохранённые дела, история запусков, защита от дублирования |
| **Интерактивный граф** | Древо для чтения иерархии, радиальные облака для обзора инфраструктуры, поиск объектов, свойства нод и обратный поиск по организации или email |
| **Объяснение графа** | Экспорт текущего расследования в Markdown и подготовленный промпт для ручного разбора в Google AI Mode |
| **Доска дел** | Красные нити между делами, фильтр и переход к общей сущности |
| **Сбор и обогащение** | DNS, почтовые записи, Certificate Transparency, HTTP и RIPEstat |
| **Частичные результаты** | Просмотр ошибок источников, повтор отдельного запроса без полного пересбора |

### Источники данных

| Источник | Что получаем |
| :--- | :--- |
| DNS | A, AAAA, CNAME, NS, TXT, CAA, SOA, MX и адреса DNS-серверов |
| Mail | Почтовые серверы, их IP и основные механизмы SPF |
| [crt.sh](https://crt.sh/) | Имена из журналов Certificate Transparency и результаты DNS-разрешения |
| HTTP | Доступность найденных поддоменов, редиректы и статус ответа |
| [RIPEstat](https://stat.ripe.net/) | BGP-префиксы, ASN, организации, доступные регистрационные контакты и сетевые связи |

Nodin отделяет общие сущности от фоновых совпадений - одинаковая страна или распространённая TXT-запись сами по себе не связывают дела

## Архитектура

```mermaid
flowchart LR
    browser["Браузер"]
    subgraph compose["Docker Compose"]
        direction LR
        web["Frontend<br/>React · Nginx"]
        api["API<br/>FastAPI · Pydantic"]
        svc["Services<br/>CRUD · discovery · retry"]
        db[("PostgreSQL 16")]
        web -->|"/api"| api
        api --> svc
        svc -->|"Unit of Work<br/>SQLAlchemy"| db
    end
    external["DNS · crt.sh<br/>HTTP · RIPEstat"]
    browser <-->|"localhost:3000"| web
    svc <-->|"Сетевые запросы"| external

    classDef node fill:#141c25,stroke:#42617b,color:#dce7ef
    classDef data fill:#19302b,stroke:#529c82,color:#e2f5ee
    classDef outside fill:#25202a,stroke:#947a9d,color:#f0e2f3
    class web,api,svc node
    class db data
    class external outside
```

### Инженерные решения

- **[Асинхронный сбор](services/service.py)** - независимые DNS, Mail и crt.sh запускаются параллельно, HTTP-проверки и RIPEstat обогащают базовый граф вне транзакции БД
- **[Целостность данных](services/repository/uow.py)** - UNIQUE-ограничения защищают от параллельного создания дубликатов, UPSERT дополняет свойства сущностей, Unit of Work объединяет сохранение графа и статусов
- **[Корреляция расследований](frontend/src/graph/connections.ts)** - общий реестр сущностей и таблица принадлежности сохраняют происхождение данных, API агрегирует `case_ids` нод и рёбер, фронтенд выделяет общие объекты
- **[Устойчивость к отказам](services/retry.py)** - обязательные источники определяют статус дела, RIPEstat не блокирует завершение, отдельные попытки записываются в историю
- **[Отрисовка](frontend/src/graph/scene.ts)** - собственная модель графа и Canvas 2D с детерминированными раскладками, плавным переходом к рассчитанным позициям и управлением масштабом

[Схема базы данных, транзакции и устройство бэкенда](docs/backend.md) &nbsp;·&nbsp; [Интерактивная карта кода в GitDiagram](https://gitdiagram.com/sanyatrava/Nodin)

### Структура проекта

```text
backend/              # FastAPI, Pydantic, HTTP-маршруты
services/             # сценарии расследований и сборщики данных
  repository/         # модели, репозитории и Unit of Work
migration/            # миграции Alembic
frontend/
  src/graph/          # корреляция, раскладка, Canvas, анимация
  src/components/     # интерфейс расследования и доска дел
  tests/              # тесты графа и демо
tests/                # тесты API, источников и PostgreSQL
docs/                 # документация
```

## API

Swagger UI - **[localhost:8000/docs](http://localhost:8000/docs)**

| Метод | Маршрут | Назначение |
| :--- | :--- | :--- |
| POST | `/api/investigations` | Создать расследование и собрать граф |
| GET | `/api/investigations` | Список сохранённых дел |
| GET | `/api/investigations/{id}` | Граф и статусы одного дела |
| PATCH | `/api/investigations/{id}` | Изменить название или заметки |
| DELETE | `/api/investigations/{id}` | Удалить дело |
| GET | `/api/investigations/network` | Общий граф всех расследований |
| GET | `/api/investigations/{id}/runs` | История запусков и статусы источников |
| GET | `/api/investigations/reverse-search` | Найти дела по организации или email |
| POST | `/api/investigations/{id}/sources/{source}/retry` | Повторить один источник |

Изменение названия, заметок, история и удаление доступны на доске дел и через API

[Примеры curl, контракты ответов и статусы ошибок](docs/backend.md#api)

## Разработка и тесты

<details>
<summary><strong>Бэкенд - Python, uv, unittest</strong></summary>

В корне проекта, с установленным [uv](https://docs.astral.sh/uv/):

```bash
uv sync --frozen
uv run python -m unittest discover -s tests -v
```

Интеграционные тесты требуют отдельной PostgreSQL и `NODIN_TEST_DATABASE_URL` - подробности в [документации](docs/backend.md#тесты)

</details>

<details>
<summary><strong>Фронтенд - Node.js 22, TypeScript, Vite</strong></summary>

```bash
cd frontend
npm ci
npm test
npx tsc --noEmit
npm run build
```

Тесты покрывают общие сущности, происхождение данных, повтор источников, демо, раскладку и переходы между режимами графа

</details>

## Ограничения

Nodin рассчитан на доверенное локальное использование - приложение не содержит авторизации, порты фронтенда и API привязаны к `127.0.0.1`, база не публикуется наружу

Данные из открытых источников могут быть неполными или устаревшими, а совпадение IP, ASN или регистрационного контакта - повод для дальнейшей проверки, но не доказательство общего владельца

HTTP-проверка обращается к исследуемым хостам - используй инструмент только для инфраструктуры, которую имеешь право проверять

---

<div align="center">

`NODIN // follow the evidence`

</div>
