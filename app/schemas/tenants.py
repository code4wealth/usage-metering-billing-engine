"""Public request and response contracts for /tenants."""

from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, model_validator

TenantName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]+$"),
]


class TenantCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: TenantName
    email: EmailStr


class TenantUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: TenantName | None = None
    email: EmailStr | None = None

    @model_validator(mode="after")
    def require_changes(self) -> Self:
        changes = self.model_dump(exclude_unset=True)
        if not changes or None in changes.values():
            raise ValueError("Supply at least one field and do not set it to null")
        return self


class TenantRegistered(BaseModel):
    tenant_id: UUID
    api_key: str = Field(repr=False)
    plan: Literal["free"] = "free"
    note: str = "Store this key now; it will not be shown again."


class TenantProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    tenant_id: UUID = Field(validation_alias="id")
    name: str
    email: str
    created_at: datetime
