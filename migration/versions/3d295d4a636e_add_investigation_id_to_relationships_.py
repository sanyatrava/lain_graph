"""add investigation_id to relationships and drop observations

Revision ID: 3d295d4a636e
Revises: 953047f0eb8b
Create Date: 2026-12-05 19:08:47.290880

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '3d295d4a636e'
down_revision: Union[str, Sequence[str], None] = '953047f0eb8b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_table('observations')
    op.execute("TRUNCATE TABLE relationships CASCADE;")
    op.add_column('relationships', sa.Column('investigation_id', sa.Integer(), nullable=False))
    op.drop_constraint(op.f('uq_rel_source_target_type'), 'relationships', type_='unique')
    op.create_unique_constraint(
        'uq_rel_source_target_type',
        'relationships',
        ['source_id', 'target_id', 'investigation_id', 'type'],
    )
    op.create_index(op.f('ix_relationships_investigation_id'), 'relationships', ['investigation_id'], unique=False)
    op.create_foreign_key(
        'fk_relationships_investigation_id',
        'relationships',
        'investigations',
        ['investigation_id'],
        ['id'],
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint('fk_relationships_investigation_id', 'relationships', type_='foreignkey')
    op.drop_index(op.f('ix_relationships_investigation_id'), table_name='relationships')
    op.drop_constraint('uq_rel_source_target_type', 'relationships', type_='unique')
    op.create_unique_constraint(
        op.f('uq_rel_source_target_type'),
        'relationships',
        ['source_id', 'target_id', 'type'],
        postgresql_nulls_not_distinct=False,
    )
    op.drop_column('relationships', 'investigation_id')
    op.create_table(
        'observations',
        sa.Column('id', sa.INTEGER(), autoincrement=True, nullable=False),
        sa.Column('relationship_id', sa.INTEGER(), autoincrement=False, nullable=False),
        sa.Column('discovery_run_id', sa.INTEGER(), autoincrement=False, nullable=False),
        sa.Column('observed_at', postgresql.TIMESTAMP(), server_default=sa.text('now()'), autoincrement=False, nullable=False),
        sa.Column('first_seen', postgresql.TIMESTAMP(), server_default=sa.text('now()'), autoincrement=False, nullable=False),
        sa.Column('last_seen', postgresql.TIMESTAMP(), server_default=sa.text('now()'), autoincrement=False, nullable=False),
        sa.Column('raw_data', postgresql.JSONB(astext_type=sa.Text()), autoincrement=False, nullable=False),
        sa.Column('source', sa.VARCHAR(), autoincrement=False, nullable=False),
        sa.ForeignKeyConstraint(['discovery_run_id'], ['discovery_runs.id'], name=op.f('observations_discovery_run_id_fkey')),
        sa.ForeignKeyConstraint(['relationship_id'], ['relationships.id'], name=op.f('observations_relationship_id_fkey')),
        sa.PrimaryKeyConstraint('id', name=op.f('observations_pkey')),
    )
