"""Preserve the rates used on each new record and the issuance time of new keys."""

from alembic import op
import sqlalchemy as sa

revision = "0004_audit_metadata"
down_revision = "0003_receipt_payments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Historical rates and issue times cannot be reconstructed from current configuration.
    op.add_column("api_keys", sa.Column("created_at", sa.DateTime(timezone=True), nullable=True))
    for column in ("input_rate_micro_per_million", "output_rate_micro_per_million"):
        op.add_column("usage_records", sa.Column(column, sa.BigInteger(), nullable=True))


def downgrade() -> None:
    op.drop_column("usage_records", "output_rate_micro_per_million")
    op.drop_column("usage_records", "input_rate_micro_per_million")
    op.drop_column("api_keys", "created_at")
