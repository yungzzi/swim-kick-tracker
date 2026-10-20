import hashlib
import json
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal

from .database import add_operation, read_records, write_records
from .schemas import LOCAL_TZ, Record


class Conflict(Exception):
    pass


class MissingRecord(Exception):
    pass


def distance(cm):
    return format(Decimal(cm) / 100, ".2f")


def exported_record(record):
    return {"id": record["id"], "distance": distance(record["distance_cm"]),
            "datetime": record["datetime"], "note": record["note"], "kind": record["kind"]}


def totals(records):
    return {"distance": distance(sum(r["distance_cm"] for r in records)),
            "record_count": len(records),
            "training_count": sum(r["kind"] == "training" for r in records)}


def group_key(record, mode):
    day = datetime.fromisoformat(record["datetime"]).date()
    if mode == "year":
        return str(day.year)
    if mode == "month":
        return day.strftime("%Y-%m")
    if mode == "week":
        iso = day.isocalendar()
        return f"{iso.year}-W{iso.week:02d}"
    if mode == "day":
        return day.isoformat()
    return "all"


def summary(records, now=None):
    now = now or datetime.now(LOCAL_TZ)
    reference = {"datetime": now.replace(tzinfo=None).isoformat()}
    month = group_key(reference, "month")
    week = group_key(reference, "week")
    result = totals(records)
    result["month"] = totals([r for r in records if group_key(r, "month") == month])
    result["week"] = totals([r for r in records if group_key(r, "week") == week])
    months = defaultdict(list)
    weeks = defaultdict(list)
    for record in records:
        months[group_key(record, "month")].append(record)
        weeks[group_key(record, "week")].append(record)
    # Exactly twelve calendar months/weeks, including zero-activity periods.
    result["months"] = []
    current = now.year * 12 + now.month - 1
    for offset in range(11, -1, -1):
        year, zero_month = divmod(current - offset, 12)
        key = f"{year:04d}-{zero_month + 1:02d}"
        result["months"].append({"key": key, **totals(months[key])})
    monday = now.date() - timedelta(days=now.weekday())
    result["weeks"] = []
    for offset in range(11, -1, -1):
        start = monday - timedelta(weeks=offset)
        iso = start.isocalendar()
        key = f"{iso.year}-W{iso.week:02d}"
        result["weeks"].append({"key": key, "start": start.isoformat(),
                                "end": (start + timedelta(days=6)).isoformat(),
                                **totals(weeks[key])})
    result["all_months"] = [{"key": key, **totals(months[key])} for key in sorted(months)
                            if months[key]]
    cumulative = 0
    result["cumulative"] = []
    for record in records:
        cumulative += record["distance_cm"]
        result["cumulative"].append({"datetime": record["datetime"], "distance": distance(cumulative)})
    return result


def state(connection, mode="all"):
    records = read_records(connection)
    grouped = defaultdict(list)
    for record in reversed(records):
        grouped[group_key(record, mode)].append(record)
    operation = connection.execute("SELECT id,description,created_at FROM operations "
                                   "ORDER BY id DESC LIMIT 1").fetchone()
    return {
        "revision": connection.execute("SELECT revision FROM metadata WHERE id=1").fetchone()[0],
        "records": [exported_record(r) for r in reversed(records)],
        "groups": [{"key": key, **totals(grouped[key]),
                    "records": [exported_record(r) for r in grouped[key]]}
                   for key in sorted(grouped, reverse=True)],
        "summary": summary(records),
        "undo": dict(operation) if operation else None,
        "timezone": "Asia/Shanghai",
    }


def import_document(document):
    if isinstance(document.get("records"), list):
        if document.get("version", 1) not in (1, 2):
            raise ValueError("备份版本暂不支持，请使用当前或旧版备份")
        source = document["records"]
        source_name = "网页版 JSON"
    elif isinstance(document.get("logs"), list):
        source_name = "旧命令行 JSON"
        source = []
        for index, log in enumerate(document["logs"]):
            if not isinstance(log, dict):
                raise ValueError(f"第 {index + 1} 条日志不是对象")
            operation = str(log.get("operation", ""))
            initial = operation == "首次设置初始距离"
            kind = "balance" if initial else (
                "training" if operation == "录入本次打腿距离" and Decimal(str(log["change_value"])) > 0
                else "adjustment")
            source.append({"id": f"legacy{index + 1:02d}", "distance": log["change_value"],
                           "datetime": log["time"], "note": "初始累计" if initial else (
                               "" if kind == "training" else operation), "kind": kind})
    else:
        raise ValueError("需要包含 records 或 logs 的 JSON 备份")
    if len(source) > 5000:
        raise ValueError("一次最多导入 5000 条记录")
    records = []
    identifiers = set()
    for index, item in enumerate(source):
        if not isinstance(item, dict):
            raise ValueError(f"第 {index + 1} 条记录不是对象")
        # Stable IDs make preview hashes repeatable even for old exports without IDs.
        item = dict(item)
        item.setdefault("id", f"import{index + 1:05d}")
        if "kind" not in item:
            item["kind"] = "balance" if item.get("note") == "初始累计" else (
                "adjustment" if Decimal(str(item.get("distance", "NaN"))) <= 0 else "training")
        record = Record.model_validate(item).stored()
        if record["id"] in identifiers:
            raise ValueError(f"第 {index + 1} 条记录 ID 重复")
        identifiers.add(record["id"])
        records.append(record)
    records.sort(key=lambda r: (r["datetime"], r["id"]))
    if "logs" in document and "total_distance" in document:
        expected = Decimal(str(document["total_distance"]))
        if expected != Decimal(sum(r["distance_cm"] for r in records)) / 100:
            raise ValueError("旧文件累计与日志求和不符，需先核对，未导入任何记录")
    fingerprint = hashlib.sha256(json.dumps(records, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    preview = {"source": source_name, **totals(records), "preview_hash": fingerprint,
               "first": records[0]["datetime"] if records else None,
               "last": records[-1]["datetime"] if records else None,
               "balance_count": sum(r["kind"] == "balance" for r in records),
               "adjustment_count": sum(r["kind"] == "adjustment" for r in records)}
    return records, preview


def mutate(database, mutation, action, payload=None, record_id=None):
    serializable = mutation.model_dump(mode="json")
    fingerprint = hashlib.sha256(json.dumps([action, record_id, serializable],
                                            sort_keys=True).encode()).hexdigest()
    with database.transaction(write=True) as connection:
        previous = connection.execute("SELECT * FROM mutations WHERE request_id=?",
                                      (mutation.request_id,)).fetchone()
        if previous:
            if previous["fingerprint"] != fingerprint:
                raise Conflict("请求编号已用于其他操作，请刷新后重试")
            return state(connection)
        revision = connection.execute("SELECT revision FROM metadata WHERE id=1").fetchone()[0]
        if revision != mutation.revision:
            raise Conflict("记录已在其他页面更新，请刷新后核对再保存；当前输入已保留")
        before = read_records(connection)
        records = list(before)
        if action in ("新增记录", "编辑记录"):
            record = payload
            if action == "新增记录":
                if len(records) >= 5000:
                    raise ValueError("记录已达 5000 条上限，请先导出归档")
                if any(r["id"] == record["id"] for r in records):
                    raise Conflict("记录 ID 已存在")
                records.append(record)
            else:
                if not any(r["id"] == record_id for r in records):
                    raise MissingRecord("记录不存在")
                record["id"] = record_id
                records = [record if r["id"] == record_id else r for r in records]
        elif action == "删除记录":
            if not any(r["id"] == record_id for r in records):
                raise MissingRecord("记录不存在")
            records = [r for r in records if r["id"] != record_id]
        elif action == "导入数据":
            records = payload
        elif action == "清空记录":
            records = []
        elif action == "撤销":
            operation = connection.execute("SELECT * FROM operations ORDER BY id DESC LIMIT 1").fetchone()
            if not operation:
                raise Conflict("暂无可撤销的操作")
            records = json.loads(operation["before_json"])
            connection.execute("DELETE FROM operations WHERE id=?", (operation["id"],))
        else:
            raise ValueError("未知操作")
        if action != "撤销":
            add_operation(connection, action, before)
        write_records(connection, records)
        connection.execute("UPDATE metadata SET revision=revision+1 WHERE id=1")
        connection.execute("INSERT INTO mutations VALUES(?,?,?)",
                           (mutation.request_id, fingerprint, revision + 1))
        connection.execute("DELETE FROM mutations WHERE resulting_revision<?", (revision - 1000,))
        return state(connection)
