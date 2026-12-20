"""Conditional replacement transactions over JSON items with string PK and SK."""
import json
import re
import sqlite3
import time
from decimal import Decimal
from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path

from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError


def wedding_pk(wedding_id: str):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", wedding_id):
        raise ValueError("Invalid wedding ID")
    return f"WEDDING#{wedding_id}"


def invite_pk(digest: str):
    if not re.fullmatch("[a-f0-9]{64}", digest):
        raise ValueError("Expected SHA-256 hex digest")
    return f"INVITE#{digest}"


class Conflict(Exception):
    """A conditional write lost a race."""


@dataclass
class Write:
    item: dict
    expected: dict = field(default_factory=dict)
    create_only: bool = False
    condition_only: bool = False


def validate_batch(writes):
    if not 1 <= len(writes) <= 100:
        raise ValueError("Expected 1 to 100 writes")
    validate_writes(writes)


def validate_writes(writes):
    keys = set()
    for w in writes:
        key = (w.item["PK"], w.item["SK"])
        if not all(isinstance(k, str) and k for k in key) or key in keys:
            raise ValueError("Keys must be nonempty and unique")
        keys.add(key)
        if w.condition_only and (w.create_only or not w.expected):
            raise ValueError("A read-only condition requires expected fields and cannot create an item")
        if w.create_only and w.expected:
            raise ValueError("Creation and field comparison are mutually exclusive")
        encode(w.item)
        encode(w.expected)


class LocalDynamoRepository:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db:
            # Concurrent first opens can race on the exclusive journal-mode change.
            # Retry on a fresh statement because SQLite may bypass busy_timeout here.
            deadline = time.monotonic() + 5
            while True:
                try:
                    if db.execute("PRAGMA journal_mode").fetchone()[0] != "wal":
                        db.execute("PRAGMA journal_mode=WAL").fetchone()
                    break
                except sqlite3.OperationalError as exc:
                    if exc.sqlite_errorcode != sqlite3.SQLITE_BUSY or time.monotonic() >= deadline:
                        raise
                    time.sleep(0.025)
            db.execute("CREATE TABLE IF NOT EXISTS items (pk TEXT, sk TEXT, body TEXT, PRIMARY KEY(pk, sk))")

    def connect(self):
        db = sqlite3.connect(self.path)
        db.execute("PRAGMA busy_timeout=5000")
        return db

    def get(self, pk, sk):
        with closing(self.connect()) as db:
            row = db.execute("SELECT body FROM items WHERE pk=? AND sk=?", (pk, sk)).fetchone()
            return json.loads(row[0]) if row else None

    def query(self, pk, prefix=""):
        with closing(self.connect()) as db:
            rows = db.execute("SELECT body FROM items WHERE pk=? AND substr(sk,1,?)=? ORDER BY sk",
                              (pk, len(prefix), prefix))
            return [json.loads(row[0]) for row in rows]

    def transact(self, writes):
        validate_batch(writes)
        self._apply(writes)

    def batch_put(self, items):
        writes = [Write(item) for item in items]
        validate_writes(writes)
        self._apply(writes)

    def _apply(self, writes):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            for w in writes:
                key = w.item["PK"], w.item["SK"]
                row = db.execute("SELECT body FROM items WHERE pk=? AND sk=?", key).fetchone()
                if row and w.create_only:
                    raise Conflict()
                current = json.loads(row[0]) if row else {}
                for name, value in w.expected.items():
                    if name not in current or encode({name: current[name]}) != encode({name: value}):
                        raise Conflict()
                if w.condition_only:
                    continue
                body = json.dumps(decode(encode(w.item)), allow_nan=False)
                db.execute("INSERT OR REPLACE INTO items VALUES (?, ?, ?)", (*key, body))


def normalize(value):
    if isinstance(value, dict):
        return {key: normalize(v) for key, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [normalize(v) for v in value]
    if isinstance(value, (float, Decimal)):
        number = Decimal(str(value))
        if not number.is_finite():
            raise ValueError("Non-finite number")
        return int(number) if number == int(number) else number
    return value


def encode(item):
    return TypeSerializer().serialize(normalize(item))["M"]


def decode(item):
    # The public JSON contract uses integers for counts and floats for fractions.
    values = TypeDeserializer().deserialize({"M": item})
    return json.loads(json.dumps(normalize(values), default=float))


class DynamoRepository:
    def __init__(self, client, table):
        self.client = client
        self.table = table

    def get(self, pk, sk):
        res = self.client.get_item(TableName=self.table, Key=encode({"PK": pk, "SK": sk}), ConsistentRead=True)
        return decode(res["Item"]) if "Item" in res else None

    def query(self, pk, prefix=""):
        args = dict(TableName=self.table, ConsistentRead=True, KeyConditionExpression="PK = :pk",
                    ExpressionAttributeValues=encode({":pk": pk}))
        if prefix:
            args["KeyConditionExpression"] += " AND begins_with(SK, :sk)"
            args["ExpressionAttributeValues"].update(encode({":sk": prefix}))
        pages = self.client.get_paginator("query").paginate(**args)
        return [decode(item) for page in pages for item in page["Items"]]

    def batch_put(self, items):
        """Stage unique rows. An interrupted batch can leave partial staging data."""
        validate_writes([Write(item) for item in items])
        for start in range(0, len(items), 25):
            pending = [{"PutRequest": {"Item": encode(i)}} for i in items[start:start + 25]]
            for attempt in range(5):
                if attempt:
                    time.sleep(0.05 * 2 ** (attempt - 1))
                result = self.client.batch_write_item(RequestItems={self.table: pending})
                pending = result.get("UnprocessedItems", {}).get(self.table, [])
                if not pending:
                    break
            else:
                raise RuntimeError(f"Staging incomplete: {len(pending)} unprocessed writes in chunk")

    def transact(self, writes):
        validate_batch(writes)
        actions = []
        for w in writes:
            put = dict(TableName=self.table, Item=encode(w.item))
            if w.create_only:
                put["ConditionExpression"] = "attribute_not_exists(PK)"
            if w.expected:
                names = {f"#k{i}": key for i, key in enumerate(w.expected)}
                values = {f":v{i}": v for i, v in enumerate(w.expected.values())}
                put.update(ConditionExpression=" AND ".join(f"{k} = {v}" for k, v in zip(names, values)),
                           ExpressionAttributeNames=names, ExpressionAttributeValues=encode(values))
            if w.condition_only:
                item = put.pop("Item")
                put["Key"] = {"PK": item["PK"], "SK": item["SK"]}
                actions.append({"ConditionCheck": put})
            else:
                actions.append({"Put": put})
        try:
            self.client.transact_write_items(TransactItems=actions)
        except ClientError as exc:
            reasons = exc.response.get("CancellationReasons", [])
            if any(r.get("Code") in ("ConditionalCheckFailed", "TransactionConflict") for r in reasons):
                raise Conflict() from exc
            raise
