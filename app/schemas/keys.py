from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints


class KeyCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[^\x00]*$")] = ""


class KeyInfo(BaseModel):
    id: UUID
    prefix: str
    label: str
    status: Literal["active", "revoked"]


class KeyIssued(KeyInfo):
    api_key: str = Field(repr=False)


class KeyDetails(KeyInfo):
    created_at: datetime | None
    last_used_at: datetime | None
    revoked_at: datetime | None
