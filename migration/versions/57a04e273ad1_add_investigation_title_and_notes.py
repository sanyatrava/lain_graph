"""Добавляем название и заметки к расследованиям"""

from alembic import op
import sqlalchemy as sa


revision = "57a04e273ad1"
down_revision = "3d295d4a636e"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Старые дела остаются в базе, новые поля для них будут NULL
    op.add_column("investigations", sa.Column("title", sa.Text(), nullable=True))
    op.add_column("investigations", sa.Column("notes", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("investigations", "notes")
    op.drop_column("investigations", "title")
