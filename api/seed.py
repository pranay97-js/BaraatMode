"""Idempotent demo fixture seeding & reset restricted strictly to demo wedding IDs."""
import argparse
import sqlite3
import time
from contextlib import closing

from api.config import build_repository, ensure_local_table_exists, get_settings
from fixtures.wedding import wedding
from shared.repository import DynamoRepository, LocalDynamoRepository, encode, invite_pk, wedding_pk


def _assert_demo_id(wedding_id: str) -> None:
    if wedding_id != "demo" and not wedding_id.startswith("demo-"):
        raise ValueError("Seed and reset are strictly restricted to demo wedding IDs")


def _clear_demo_partition(repo, pk: str) -> None:
    """Delete demo partition items while preserving trusted STAFF# membership records."""
    existing_rows = repo.query(pk)
    invite_digests = [row["tokenDigest"] for row in existing_rows if row.get("SK", "").startswith("INVITE#") and row.get("tokenDigest")]

    if isinstance(repo, LocalDynamoRepository):
        with closing(repo.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM items WHERE pk = ? AND sk NOT LIKE 'STAFF#%'", (pk,))
            for digest in invite_digests:
                db.execute("DELETE FROM items WHERE pk = ? AND sk = ?", (invite_pk(digest), "META"))
        return

    if isinstance(repo, DynamoRepository):
        keys = [{"PK": pk, "SK": row["SK"]} for row in existing_rows if not str(row.get("SK", "")).startswith("STAFF#")]
        keys.extend({"PK": invite_pk(digest), "SK": "META"} for digest in invite_digests)
        for start in range(0, len(keys), 25):
            pending = [{"DeleteRequest": {"Key": encode(k)}} for k in keys[start : start + 25]]
            for attempt in range(5):
                if attempt:
                    time.sleep(0.05 * 2 ** (attempt - 1))
                res = repo.client.batch_write_item(RequestItems={repo.table: pending})
                pending = res.get("UnprocessedItems", {}).get(repo.table, [])
                if not pending:
                    break
            else:
                raise RuntimeError(f"Demo reset incomplete: {len(pending)} unprocessed deletes")
        return

    raise TypeError(f"Unsupported repository type for demo reset: {type(repo).__name__}")


def seed_demo_wedding(repo, wedding_id: str = "demo", *, reset: bool = False) -> dict:
    _assert_demo_id(wedding_id)
    pk = wedding_pk(wedding_id)
    existing_meta = repo.get(pk, "META")
    existing_rows = repo.query(pk)
    non_staff_rows = [r for r in existing_rows if not str(r.get("SK", "")).startswith("STAFF#")]

    is_complete = bool(
        existing_meta
        and existing_meta.get("seedComplete") is True
        and len(non_staff_rows) >= int(existing_meta.get("expectedItemCount", 0))
    )

    if is_complete and not reset:
        return {"seeded": False, "alreadyPresent": True, "itemCount": len(non_staff_rows)}

    if reset or non_staff_rows:
        _clear_demo_partition(repo, pk)

    snapshot, _ = wedding(benchmark=False)
    items: list[dict] = []

    items.append(
        {
            "PK": pk,
            "SK": "FLOORPLAN#main",
            "floorplanId": "main",
            "name": "Grand Winter Lawn Hall",
            "tables": [t.model_dump(mode="json") for t in snapshot.tables],
        }
    )

    default_conflicts = [
        {"left": "C2", "right": "C3", "rule": "not_same_table"},
        {"left": "C4", "right": "C5", "rule": "not_adjacent_table"},
    ]
    for sess_id, label in [("reception", "Reception Dinner"), ("brunch_preview", "Farewell Brunch (Isolated)")]:
        items.append(
            {
                "PK": pk,
                "SK": f"SESSION#{sess_id}#META",
                "sessionId": sess_id,
                "title": label,
                "floorplanId": "main",
                "activePlanId": None,
                "sessionInputRevision": 0,
                "freezeMinutes": 60,
                "conflicts": default_conflicts if sess_id == "reception" else [],
            }
        )
        for table in snapshot.tables:
            for wave_id, ready in table.perWaveReadiness.items():
                items.append(
                    {
                        "PK": pk,
                        "SK": f"SESSION#{sess_id}#WAVE#{wave_id}#TABLE#{table.id}",
                        "sessionId": sess_id,
                        "waveId": wave_id,
                        "tableId": table.id,
                        "reserve": table.reserve,
                        "readiness": ready,
                    }
                )

    for table in snapshot.tables:
        items.append({"PK": pk, "SK": f"TABLE#{table.id}", **table.model_dump(mode="json")})

    for hh in snapshot.households:
        items.append({"PK": pk, "SK": f"HH#{hh.id}", **hh.model_dump(mode="json")})

    # Stage all non-META items first, then write META with seedComplete=True last so interrupted seeds self-heal.
    repo.batch_put(items)
    meta_item = {
        "PK": pk,
        "SK": "META",
        "weddingId": wedding_id,
        "title": "Winter Hacks Demo Baraat",
        "timezone": "Asia/Kolkata",
        "sharedInputRevision": 0,
        "defaultFloorplanId": "main",
        "waves": [w.model_dump(mode="json") for w in snapshot.waves],
        "fixtureClockIso": "2026-12-19T17:00:00+05:30",
        "seedComplete": True,
        "expectedItemCount": len(items) + 1,
    }
    repo.batch_put([meta_item])
    final_non_staff = [r for r in repo.query(pk) if not str(r.get("SK", "")).startswith("STAFF#")]
    return {"seeded": True, "alreadyPresent": bool(existing_meta), "itemCount": len(final_non_staff)}


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed synthetic Baraat Mode demo wedding")
    parser.add_argument("--wedding-id", default="demo")
    parser.add_argument("--reset", action="store_true")
    args = parser.parse_args()
    settings = get_settings()
    ensure_local_table_exists(settings)
    repo = build_repository(settings)
    result = seed_demo_wedding(repo, args.wedding_id, reset=args.reset)
    print(result)


if __name__ == "__main__":
    main()
