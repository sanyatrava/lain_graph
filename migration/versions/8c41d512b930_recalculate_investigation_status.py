"""Пересчитать статус существующих дел по истории источников"""

from alembic import op

revision = "8c41d512b930"
down_revision = "57a04e273ad1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Берём последний результат каждого обязательного источника, не удаляя историю
    # Дело без результатов всех четырёх источников считается незавершённым
    op.execute("""
        WITH latest AS (
            SELECT DISTINCT ON (r.investigation_id, s.source)
                r.investigation_id, s.source, s.status
            FROM discovery_runs r
            JOIN source_results s ON s.discovery_run_id = r.id
            WHERE s.source IN ('dns', 'mail', 'crt.sh', 'probe_http')
            ORDER BY r.investigation_id, s.source, r.id DESC, s.id DESC
        ), completed AS (
            SELECT investigation_id
            FROM latest
            WHERE status = 'success'
            GROUP BY investigation_id
            HAVING count(*) = 4
        )
        UPDATE investigations
        SET status = CASE
            WHEN id IN (SELECT investigation_id FROM completed) THEN 'completed'
            ELSE 'incomplete'
        END
    """)


def downgrade() -> None:
    # Старые ошибочные статусы восстановить нельзя, историю не меняем
    pass
