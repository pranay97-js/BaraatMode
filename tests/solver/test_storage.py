import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import boto3
import pytest

from shared.repository import Conflict, DynamoRepository, LocalDynamoRepository, Write, invite_pk, wedding_pk

PK = wedding_pk("demo")
META = {"PK": PK, "SK": "META", "inputRevision": 0, "activePlanId": None}


@pytest.fixture(params=["sqlite", "dynamodb-local"])
def repo(request, tmp_path):
    if request.param == "sqlite":
        yield LocalDynamoRepository(tmp_path / "items.sqlite")
        return
    port = os.getenv("TRACK_A_DDB_PORT")
    if not port:
        pytest.skip("Set TRACK_A_DDB_PORT to run DynamoDB Local parity checks")
    client = boto3.client("dynamodb", endpoint_url=f"http://127.0.0.1:{int(port)}",
                          region_name="ap-south-1", aws_access_key_id="test", aws_secret_access_key="test")
    table = "test" + uuid4().hex
    client.create_table(TableName=table, BillingMode="PAY_PER_REQUEST",
                        KeySchema=[{"AttributeName": "PK", "KeyType": "HASH"},
                                   {"AttributeName": "SK", "KeyType": "RANGE"}],
                        AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k in ("PK", "SK")])
    try:
        yield DynamoRepository(client, table)
    finally:
        client.delete_table(TableName=table)


def test_atomic(repo):
    repo.transact([Write(META, create_only=True)])
    actual = repo.get(PK, "META")
    new = dict(actual, inputRevision=1)
    repo.transact([Write(new, {"inputRevision": 0, "activePlanId": None})])
    with pytest.raises(Conflict):
        repo.transact([Write({"PK": PK, "SK": "HH#2"}), Write(META, {"inputRevision": 0})])
    assert repo.query(PK) == [new]
    with pytest.raises(Conflict):
        repo.transact([Write(META, create_only=True)])
    with pytest.raises(ValueError):
        repo.transact([Write(META), Write(new)])


def test_prefix(repo):
    rows = [{"PK": PK, "SK": "HH#" + key} for key in ("a", "b")]
    repo.transact([Write(rows[1]), Write(META), Write(rows[0])])
    assert repo.query(PK, "HH#") == rows
    assert repo.get(PK, "missing") is None


def test_competing_writes(repo):
    repo.transact([Write(META)])
    barrier = Barrier(2)

    def replace(plan):
        barrier.wait(timeout=5)
        try:
            repo.transact([Write(dict(META, activePlanId=plan), {"activePlanId": None, "inputRevision": 0})])
            return plan
        except Conflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        winners = list(filter(None, pool.map(replace, ["a", "b"])))
    assert winners == [repo.get(PK, "META")["activePlanId"]]


def test_simultaneous_first_open(tmp_path):
    path = tmp_path / "fresh.sqlite"
    barrier = Barrier(8)

    def start(index):
        barrier.wait(timeout=10)
        store = LocalDynamoRepository(path)
        store.transact([Write({"PK": PK, "SK": f"HH#{index}"}, create_only=True)])

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(start, range(8)))
    assert len(LocalDynamoRepository(path).query(PK)) == 8


def test_restart(tmp_path):
    path = tmp_path / "state.db"
    LocalDynamoRepository(path).transact([Write(META)])
    assert LocalDynamoRepository(path).get(PK, "META") == META


def test_condition_only_preserves_metadata(repo):
    key = {"PK": PK, "SK": "META"}
    original = dict(key, sharedInputRevision=4, title="Current")
    guard = Write(key, {"sharedInputRevision": 4}, condition_only=True)
    event = {"PK": PK, "SK": "OUTBOX#PUB#reception#p2"}
    with pytest.raises(Conflict):
        repo.transact([guard])
    assert repo.get(PK, "META") is None
    repo.transact([Write(original)])
    repo.transact([guard, Write(event, create_only=True)])
    assert repo.get(PK, "META") == original
    assert repo.get(PK, event["SK"]) == event
    changed = dict(original, sharedInputRevision=5)
    repo.transact([Write(changed)])
    with pytest.raises(Conflict):
        repo.transact([Write(dict(event, status="changed")), guard])
    assert repo.get(PK, event["SK"]) == event
    assert repo.get(PK, "META") == changed


def test_invalid_condition_only(repo):
    with pytest.raises(ValueError):
        repo.transact([Write(META, condition_only=True)])
    with pytest.raises(ValueError):
        repo.transact([Write(META, {"inputRevision": 0}, create_only=True, condition_only=True)])


def test_keys():
    assert invite_pk("a" * 64) == "INVITE#" + "a" * 64
    with pytest.raises(ValueError):
        invite_pk("unhashed")
    with pytest.raises(ValueError):
        wedding_pk("demo#other")


def test_bulk_staging_and_metrics(repo):
    from decimal import Decimal

    rows = [{"PK": PK, "SK": f"PLAN#p#ASSIGN#{i:03}", "metrics": [0.012, Decimal("1.5"), 2]}
            for i in range(101)]
    repo.batch_put(rows)
    stored = repo.query(PK, "PLAN#p#ASSIGN#")
    assert len(stored) == 101
    assert stored[-1]["metrics"] == [0.012, 1.5, 2]
    assert isinstance(stored[-1]["metrics"][2], int)
    repo.transact([Write(dict(stored[0], solveMillis=12), {"metrics": rows[0]["metrics"]})])
    assert repo.get(PK, rows[0]["SK"])["solveMillis"] == 12
    with pytest.raises(ValueError):
        repo.transact([Write(row) for row in rows])
    with pytest.raises(ValueError):
        repo.batch_put([META, META])
    with pytest.raises(ValueError):
        repo.batch_put([dict(META, invalid=float("inf"))])


def test_unprocessed_retry(monkeypatch):
    from unittest.mock import Mock

    monkeypatch.setattr("shared.repository.time.sleep", lambda _: None)
    client = Mock()
    sizes = []

    def partial(RequestItems):
        pending = RequestItems["demo"]
        sizes.append(len(pending))
        return {"UnprocessedItems": {"demo": pending[-1:]}} if len(sizes) == 1 else {}

    client.batch_write_item.side_effect = partial
    store = DynamoRepository(client, "demo")
    store.batch_put([{"PK": PK, "SK": str(i)} for i in range(26)])
    assert sizes == [25, 1, 1]
    client.batch_write_item.reset_mock()
    client.batch_write_item.side_effect = lambda RequestItems: {"UnprocessedItems": RequestItems}
    with pytest.raises(RuntimeError, match="Staging incomplete"):
        store.batch_put([META])
    assert client.batch_write_item.call_count == 5


def test_sqlite_settings(tmp_path):
    from contextlib import closing

    with closing(LocalDynamoRepository(tmp_path / "local.db").connect()) as db:
        assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert db.execute("PRAGMA busy_timeout").fetchone()[0] == 5000
