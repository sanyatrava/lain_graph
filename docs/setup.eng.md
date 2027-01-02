# Running and maintaining Nodin

[← Back to README](README.eng.md)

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

To choose different database credentials on a fresh installation, copy [`.env.example`](../.env.example) to `.env` and edit the three values before the first launch

| Variable | Default |
| :--- | :--- |
| `POSTGRES_USER` | `postgres` |
| `POSTGRES_PASSWORD` | `postgres` |
| `POSTGRES_DB` | `lain_graph` |

The legacy database and Compose project name `lain_graph` remain unchanged to preserve saved cases when the directory is renamed - if you used a custom project name with `-p`, keep using it to access the existing volume

PostgreSQL initializes its credentials when the volume is first created - editing `.env` later does not change credentials inside an existing database

</details>

<details>
<summary><strong>Back up and update</strong></summary>

Before upgrading an existing installation, save a database backup while the services are running

```bash
docker compose exec -T db sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /tmp/nodin.dump'
docker compose cp db:/tmp/nodin.dump ../nodin.dump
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
- If a discovery request returns HTTP 504, check the backend logs and saved cases before starting it again - Nginx has a default 60-second upstream read timeout and public sources can take longer
- For migration or database errors, inspect `docker compose logs backend db` and preserve the existing volume

Do not use `docker compose down -v` as a routine fix - it deletes the database volume and saved investigations

</details>

> [!IMPORTANT]
> Nodin is currently intended for trusted local use - the default configuration binds ports 3000 and 8000 to 127.0.0.1, leaves PostgreSQL unpublished and does not provide application authentication
>
> Use Docker Engine 28 or newer - earlier versions have a known issue with localhost-published ports being reachable from other hosts on the same local network
>
> Do not expose it directly to the Internet, and investigate only systems you are authorized to inspect
