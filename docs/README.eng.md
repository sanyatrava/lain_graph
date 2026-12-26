<div align="center">
  
<img src="docs/assets/lain-banner.svg" alt="LAIN - Domain intelligence and investigations" width="100%">
  
**A local OSINT workspace for investigating domains and mapping their infrastructure**
  
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)](https://docs.docker.com/compose/)
![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)
![Python](https://img.shields.io/badge/Python-3.13-3776AB?style=flat-square&logo=python&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)
  
[Quick start](#quick-start) &nbsp;·&nbsp; [Features](#features) &nbsp;·&nbsp; [Operations](#operations) &nbsp;·&nbsp; [Русский](../README.md)
  
</div>
  
## Quick start
  
All you need is [Git](https://git-scm.com/downloads), [Docker with Docker Compose](https://docs.docker.com/compose/install/) and a browser - Python, Node.js and PostgreSQL are installed inside the containers
  
Start Docker, then run these three commands in a terminal
  
```bash
git clone --branch features --single-branch https://github.com/sanyatrava/lain_graph.git
cd lain_graph
docker compose up -d --build
```
  
Open **[http://localhost:3000](http://localhost:3000)**
  
> The current development version lives on the `features` branch
>
> No API keys, account registration or mandatory configuration file is required
>
> The first build downloads dependencies and may take a few minutes - wait for the backend to finish applying database migrations
  
### First investigation
  
1. Enter a domain such as `example.com` in the investigation panel
2. Click **Начать** to collect and save the case
3. Explore DNS records, subdomains, IP addresses, network data and relationships
4. Open **Доска дел** to revisit saved cases or follow red threads between common entities
  
Want to explore the interface without querying a real domain? Click **Открыть демо-расследование** for a sample graph
  
## Features
  
| Feature | What you can do |
| :--- | :--- |
| Investigation workspace | Start and revisit saved domain investigations |
| Interactive graph | Pan, zoom, expand branches and inspect individual entities in tree or cloud mode |
| Detective board | See saved cases, shared entities and connections between different domains |
| DNS and mail | Explore DNS records, nameservers, mail servers and SPF data |
| Certificate transparency | Discover subdomains using [crt.sh](https://crt.sh/) |
| Network intelligence | Inspect IPs, BGP prefixes, ASN, organizations and available registration contacts from [RIPEstat](https://stat.ripe.net/) |
| Source status | Inspect source errors and retry individual supported sources |
  
Shared infrastructure or contact information is an investigative lead, not proof that domains have the same owner
  
## How it runs
  
| Service | Role | Address |
| :--- | :--- | :--- |
| `frontend` | React interface served by Nginx | [localhost:3000](http://localhost:3000) |
| `backend` | FastAPI, discovery services and automatic Alembic migrations | [localhost:8000/docs](http://localhost:8000/docs) |
| `db` | PostgreSQL 16, persistent investigation storage | Internal Compose network |
  
Nginx forwards `/api` requests to the backend, which stores cases in the named `postgres_data` volume
  
Discovery runs on your machine, but needs Internet access to public DNS, certificate transparency, RIPEstat and the investigated hosts
  
## Operations
  
Run these commands from the repository directory
  
| Task | Command |
| :--- | :--- |
| Check services | `docker compose ps` |
| Follow logs | `docker compose logs -f backend frontend` |
| Stop the application | `docker compose down` |
| Start again | `docker compose up -d` |
| Rebuild after code changes | `docker compose up -d --build` |
  
`docker compose down` stops the application without removing the database volume, so saved investigations remain available on the next launch
  
<details>
<summary><strong>Optional configuration</strong></summary>
  
The default Compose settings work without a `.env` file
  
To choose different database credentials on a fresh installation, copy [`.env.example`](.env.example) to `.env` and edit the three values before the first launch
  
| Variable | Default |
| :--- | :--- |
| `POSTGRES_USER` | `postgres` |
| `POSTGRES_PASSWORD` | `postgres` |
| `POSTGRES_DB` | `lain_graph` |
  
PostgreSQL initializes its credentials when the volume is first created - editing `.env` later does not change credentials inside an existing database
  
</details>
  
<details>
<summary><strong>Back up and update</strong></summary>
  
Before upgrading an existing installation, save a database backup while the services are running
  
```bash
docker compose exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /tmp/lain_graph.dump'
docker compose cp db:/tmp/lain_graph.dump ../lain_graph.dump
```
  
Keep the backup outside Git - it can contain your investigation data
  
Then update the checked-out branch and rebuild
  
```bash
git pull --ff-only
docker compose up -d --build
```
  
The backend applies Alembic migrations on startup - older schema migrations can change or remove historical relationship data, so keep a backup and inspect migration changes before upgrading
  
</details>
  
<details>
<summary><strong>Troubleshooting</strong></summary>
  
- Check that Docker is running with `docker compose version` and `docker compose ps`
- If the web interface does not load, make sure host ports `3000` and `8000` are free
- If the interface loads but the case list fails, open [localhost:3000/api/investigations](http://localhost:3000/api/investigations) - an empty list is normal on a fresh installation, and backend logs show startup or database errors
- If a build fails at `network: host`, check whether your Docker builder supports host networking - this is currently requested by both image builds
- If a discovery request returns HTTP 504, check the backend logs and saved cases before starting it again - Nginx has a default 60-second upstream read timeout and public sources can take longer
- For migration or database errors, inspect `docker compose logs backend db` and preserve the existing volume
  
Do not use `docker compose down -v` as a routine fix - it deletes the database volume and saved investigations
  
</details>
  
> [!IMPORTANT]
> LAIN is currently intended for trusted local use - the default configuration publishes ports 3000 and 8000 on host network interfaces and does not provide application authentication
>
> Do not expose it directly to the Internet, and investigate only systems you are authorized to inspect