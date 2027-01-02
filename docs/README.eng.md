<div align="center">

<img src="assets/nodin-banner.svg" alt="NODIN - Follow the evidence" width="100%">

**From a domain to an infrastructure map**

Nodin is a local OSINT workspace for investigating domains, mapping network infrastructure and discovering shared entities across cases

![Python 3.13](https://img.shields.io/badge/Python-3.13-263b50?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-263b50?style=flat-square&logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React-18-263b50?style=flat-square&logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-263b50?style=flat-square&logo=docker&logoColor=white)

[Installation](#installation) &nbsp;·&nbsp; [Demo](#demo) &nbsp;·&nbsp; [Features](#features) &nbsp;·&nbsp; [Architecture](#architecture) &nbsp;·&nbsp; [API](#api) &nbsp;·&nbsp; [Русский](../README.md)

</div>

## Installation

All you need is [Git](https://git-scm.com/downloads) and [Docker with Compose](https://docs.docker.com/compose/install/) - Python, Node.js and PostgreSQL run inside the containers

```bash
git clone https://github.com/sanyatrava/lain_graph.git nodin
cd nodin
docker compose up -d --build
```

**[Open Nodin - localhost:3000](http://localhost:3000)**

The first startup may take a few minutes while Docker downloads dependencies, starts PostgreSQL and applies Alembic migrations

No API keys, account registration or mandatory `.env` file are required

Stop the application without removing saved cases:

```bash
docker compose down
```

[Configuration, updates, backups and troubleshooting](setup.eng.md)

## Demo

<div align="center">

<img src="assets/demo-graph.webp" alt="Static render of the atlas.example and relay.example radial demo graph with shared entities and red threads" width="100%">

<sub>Static render of the sample graph in cloud mode - interface panels omitted</sub>

</div>

The interface is currently in Russian - click **Открыть демо-расследование** to explore the application using synthetic data without querying real domains

- `atlas.example` and `relay.example` share an IP, prefix, ASN, organization, contact and DNS server
- `vault.example` is connected to Relay through another network, while `archive.example` is isolated
- Open **Доска дел** (case board), select a red thread and follow a shared entity into the graph
- Atlas starts with a failed required source; retry it to see the graph and case status update

For a real investigation, enter a domain you are authorized to inspect and click **Начать** (start)

## Features

| | |
| :--- | :--- |
| **Investigations** | Persistent cases, discovery history and duplicate prevention |
| **Interactive graph** | Tree view for hierarchy, radial cloud view for an overview, object search and entity details |
| **Case board** | Red threads between cases, filtering and navigation to shared entities |
| **Discovery** | DNS, mail records, Certificate Transparency, HTTP and RIPEstat enrichment |
| **Partial results** | Source error inspection and individual retries without restarting the entire investigation |

### Data sources

| Source | Data |
| :--- | :--- |
| DNS | A, AAAA, CNAME, NS, TXT, CAA, SOA, MX and nameserver addresses |
| Mail | Mail servers, their IPs and core SPF mechanisms |
| [crt.sh](https://crt.sh/) | Names from Certificate Transparency logs and DNS resolution results |
| HTTP | Discovered subdomain availability, redirects and response status |
| [RIPEstat](https://stat.ripe.net/) | BGP prefixes, ASN, organizations, available registration contacts and network relationships |

Shared entities are distinguished from contextual coincidences - the same country or common TXT record alone does not connect cases

## Architecture

```mermaid
flowchart LR
    browser["Browser"]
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
    svc <-->|"Network requests"| external

    classDef node fill:#141c25,stroke:#42617b,color:#dce7ef
    classDef data fill:#19302b,stroke:#529c82,color:#e2f5ee
    classDef outside fill:#25202a,stroke:#947a9d,color:#f0e2f3
    class web,api,svc node
    class db data
    class external outside
```

### Engineering highlights

- **[Asynchronous discovery](../services/service.py)** - independent DNS, mail and crt.sh collectors execute concurrently; HTTP and RIPEstat enrich the base graph outside a database transaction
- **[Data integrity](../services/repository/uow.py)** - UNIQUE constraints prevent concurrent duplicate creation, UPSERT preserves existing entity properties, Unit of Work commits graph and source status changes together
- **[Cross-case correlation](../frontend/src/graph/connections.ts)** - a shared entity registry and membership table preserve provenance, the API aggregates node and edge `case_ids`, and the frontend identifies shared entities
- **[Failure handling](../services/retry.py)** - required sources determine case completion, RIPEstat is optional, individual attempts are recorded in history
- **[Rendering](../frontend/src/graph/scene.ts)** - a custom graph model and Canvas 2D renderer use deterministic layouts, smooth transitions to calculated positions and camera controls

[Database model, transactions and backend internals (Russian)](backend.md) &nbsp;·&nbsp; [Interactive code map in GitDiagram](https://gitdiagram.com/sanyatrava/lain_graph)

### Project structure

```text
backend/              # FastAPI, Pydantic, HTTP routes
services/             # investigation workflows and collectors
  repository/         # models, repositories and Unit of Work
migration/            # Alembic migrations
frontend/
  src/graph/          # correlation, layouts, Canvas, animation
  src/components/     # investigation UI and case board
  tests/              # graph and demo tests
tests/                # API, source and PostgreSQL tests
docs/                 # documentation
```

## API

Swagger UI - **[localhost:8000/docs](http://localhost:8000/docs)**

| Method | Route | Purpose |
| :--- | :--- | :--- |
| POST | `/api/investigations` | Create an investigation and collect its graph |
| GET | `/api/investigations` | List saved cases |
| GET | `/api/investigations/{id}` | Case graph and source statuses |
| PATCH | `/api/investigations/{id}` | Update title or notes |
| DELETE | `/api/investigations/{id}` | Delete a case |
| GET | `/api/investigations/network` | Combined graph of saved cases |
| POST | `/api/investigations/{id}/sources/{source}/retry` | Retry one source |

Case title and notes editing and deletion are currently available through the API, not the UI

[Request examples, response contracts and error statuses (Russian)](backend.md#api)

## Development and tests

<details>
<summary><strong>Backend - Python, uv, unittest</strong></summary>

From the repository root, with [uv](https://docs.astral.sh/uv/) installed:

```bash
uv sync --frozen
uv run python -m unittest discover -s tests -v
```

Database integration tests require a separate PostgreSQL database and `NODIN_TEST_DATABASE_URL` - see [backend documentation](backend.md#тесты)

</details>

<details>
<summary><strong>Frontend - Node.js 22, TypeScript, Vite</strong></summary>

```bash
cd frontend
npm ci
npm test
npx tsc --noEmit
npm run build
```

Tests cover shared entities, provenance, source retries, demo data, layouts and transitions between graph modes

</details>

## Limitations

Nodin is intended for trusted local use - the application does not provide authentication, frontend and API host ports bind to `127.0.0.1`, and PostgreSQL is not published

Public-source data may be incomplete or outdated, and shared IPs, ASNs or registration contacts are investigative leads, not proof of common ownership

HTTP checks contact investigated hosts directly - only inspect infrastructure you are authorized to investigate

---

<div align="center">

`NODIN // follow the evidence`

</div>
