# ставится слим питон
FROM python:3.13-slim

# установка uv
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

# создаём рабочую директорию
WORKDIR /app

# копируем зависимости
COPY pyproject.toml uv.lock ./
# не устанавливаем dev пакеты и не собираем пока что проект
RUN uv sync --frozen --no-dev --no-install-project

# ставим только внешние библиотеки, не пытаясь собрать сам проект
RUN uv sync --frozen --no-dev --no-install-project

# копируем весь проект
COPY . .
RUN uv sync --frozen --no-dev


# передаём sh потому что стоит python-slim
# -c типа команда
CMD ["sh", "-c", "uv run alembic upgrade head && exec uv run uvicorn backend.main:app --host 0.0.0.0 --port 8000" ]

