from pydantic import computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

class DatabaseSettings(BaseSettings):
    # Значения по умолчанию
    user: str = "postgres"
    password: str = "postgres"
    host: str = "localhost"
    port: int = 5432
    # Сохраняем старое имя базы для уже установленных экземпляров
    db: str = "lain_graph"

    # Настройка: искать переменные с префиксом POSTGRES_ (например, POSTGRES_USER -> user)
    model_config = SettingsConfigDict(
        env_prefix="POSTGRES_",
        env_file=BASE_DIR / ".env",
        extra="ignore",
    )

    @computed_field
    @property
    def url(self) -> str:
        # URL.create корректно экранирует специальные символы в логине и пароле
        return URL.create(
            "postgresql+asyncpg",
            username=self.user,
            password=self.password,
            host=self.host,
            port=self.port,
            database=self.db,
        ).render_as_string(hide_password=False)


class Config(BaseSettings):
    database: DatabaseSettings = DatabaseSettings()


config = Config()
