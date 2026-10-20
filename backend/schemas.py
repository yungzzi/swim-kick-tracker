import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator

LOCAL_TZ = timezone(timedelta(hours=8), "Asia/Shanghai")


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Credentials(Input):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=1024)


class Mutation(Input):
    revision: int = Field(ge=0, strict=True)
    request_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{8,100}$")


class Record(Input):
    id: str = Field(default_factory=lambda: uuid4().hex, pattern=r"^[a-zA-Z0-9_-]{1,100}$")
    distance: Decimal = Field(max_digits=12, decimal_places=2, ge=-1000000000, le=1000000000)
    datetime: str
    note: str = Field(default="", max_length=200)
    kind: Literal["training", "balance", "adjustment"] = "training"

    @field_validator("distance", mode="before")
    @classmethod
    def numeric_distance(cls, value):
        if isinstance(value, bool) or not isinstance(value, (int, float, str, Decimal)):
            raise ValueError("距离必须是数字")
        return value

    @field_validator("datetime")
    @classmethod
    def local_datetime(cls, value):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?", value):
            raise ValueError("时间格式应为 YYYY-MM-DDTHH:mm:ss")
        parsed = datetime.fromisoformat(value.replace(" ", "T").replace("Z", "+00:00"))
        if parsed.tzinfo is not None:
            parsed = parsed.astimezone(LOCAL_TZ)
        if not 1900 <= parsed.year <= 2100:
            raise ValueError("年份必须在 1900 到 2100 之间")
        return parsed.replace(tzinfo=None).isoformat(timespec="seconds")

    def stored(self):
        if self.kind == "training" and self.distance <= 0:
            raise ValueError("训练距离必须大于零；历史调整请使用调整类型")
        return {"id": self.id, "distance_cm": int(self.distance * 100),
                "datetime": self.datetime, "note": self.note, "kind": self.kind}


class RecordMutation(Mutation):
    record: Record


class ImportPreview(Input):
    document: dict[str, Any]


class ImportCommit(Mutation):
    document: dict[str, Any]
    preview_hash: str = Field(pattern=r"^[a-f0-9]{64}$")


class ClearMutation(Mutation):
    confirmation: Literal["确认清空"]
