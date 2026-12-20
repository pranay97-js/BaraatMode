from datetime import UTC, timedelta

import pytest
from pydantic import ValidationError

from fixtures.wedding import at, page12, wedding
from shared.clocks import FixtureClock, wall_now
from shared.models import Assignment, ConflictRule, Placement, Snapshot
from shared.validator import IndependentConstraintValidator
from solver.smoke import handler

validate = IndependentConstraintValidator.validate


@pytest.mark.parametrize("benchmark,people", [(False, 48), (True, 400)])
def test_seed(benchmark, people):
    data, plan = wedding(benchmark=benchmark)
    assert sum(h.groupSize for h in data.households) == people
    assert len(data.households) == people // 4
    assert Snapshot.model_validate_json(data.model_dump_json()) == data
    assert validate(data, plan) == []


def test_clocks():
    clock = FixtureClock(now=at("17:00"))
    start = wall_now()
    assert clock.advance(timedelta(minutes=10)).now == at("17:10")
    assert clock.now == at("17:00")
    assert start <= wall_now() < start + timedelta(seconds=5)
    assert start.tzinfo == UTC


def test_bad_members():
    values = page12().model_dump()
    values["departureSubgroups"][0]["members"] = ["P1", "P3"]
    with pytest.raises(ValidationError):
        type(page12()).model_validate(values)


def test_overnight_and_utc():
    values = page12().itinerary.model_dump()
    values["scheduledDeparture"] = at("23:45") - timedelta(days=1)
    itinerary = type(page12().itinerary)
    assert itinerary(**values).scheduledDeparture.tzinfo == UTC
    values["scheduledDeparture"] = at("23:45")
    with pytest.raises(ValidationError):
        itinerary(**values)


def test_readiness_and_explicit_unresolved():
    data, rows = wedding()
    data.tables[0].perWaveReadiness["W1"] = False
    assert len(validate(data, rows)) == 2
    for i in range(2):
        rows[i] = Assignment(clusterId=rows[i].clusterId, householdId=rows[i].householdId,
                             status="UNRESOLVED", reason="Table unavailable")
    assert validate(data, rows) == []


def test_page12():
    data, plan = wedding()
    data.households[0] = page12(delayed=True)
    assert validate(data, plan) == ["C1: arrival risk"]
    plan[0].wave = "W2"
    assert validate(data, plan) == ["C1: return conflict"]
    data.households[0] = page12(delayed=True, alternate=True)
    assert validate(data, plan) == []


@pytest.mark.parametrize("issue", ["capacity", "accessible", "unavailable", "duplicate", "missing",
                                    "locked", "not_same_table", "not_adjacent_table", "mismatch"])
def test_invalid_assignment(issue):
    data, rows = wedding()
    if issue == "capacity":
        data.tables[0].capacity = 7
    elif issue == "accessible":
        data.tables[0].accessiblePositions = 0
    elif issue == "unavailable":
        data.tables[0].reserve = True
    elif issue == "duplicate":
        rows.append(rows[0])
    elif issue == "missing":
        rows.pop()
    elif issue == "locked":
        data.locks["C1"] = Placement(wave="W2", table="T0")
    elif issue == "mismatch":
        rows[0].householdId = "H2"
    else:
        right = "C2" if issue == "not_same_table" else "C3"
        data.conflicts.append(ConflictRule(left="C1", right=right, rule=issue))
    assert any(issue in error for error in validate(data, rows))


def test_smoke():
    snapshot, _ = wedding()
    with pytest.raises(ValueError):
        handler(snapshot.model_dump(mode="json"))
    snapshot.waves.pop()
    for table in snapshot.tables:
        del table.perWaveReadiness["W2"]
    payload = snapshot.model_dump(mode="json")
    runs = [handler(payload) for _ in range(3)]
    print("CP-SAT seconds", [run["solveSeconds"] for run in runs])
    for run in runs:
        assert run["status"] == "OPTIMAL"
        assert run["assignments"] == runs[0]["assignments"]
        assert run["solveSeconds"] < 2
        assert not validate(snapshot, [Assignment(**a) for a in run["assignments"]])
    payload["tables"][0]["capacity"] -= 1
    assert handler(payload)["status"] == "INFEASIBLE"


@pytest.mark.parametrize("wave,reason", [("W1", "arrival risk"), ("W2", "return conflict")])
def test_locked_timing(wave, reason):
    data, rows = wedding()
    data.households[0] = page12(delayed=True)
    rows[0].wave = wave
    data.locks["C1"] = Placement(wave=wave, table="T0")
    result = IndependentConstraintValidator.validate_with_exceptions(data, rows)
    assert result.lockedExceptions == [f"C1: {reason}"]
    assert not result.errors and not validate(data, rows)
    data.tables[0].accessiblePositions = 0
    assert any("accessible" in error for error in validate(data, rows))


def test_fallback_and_defaults():
    data, rows = wedding()
    home = data.households[0]
    assert not home.isWalkIn and not home.seatingClusters[0].requiresHeated
    wave = data.waves[0]
    assert (wave.mealStart, wave.freezeMinutes, wave.resetMinutes) == (None, 60, 30)
    home.itinerary.etaBounds = None
    home.itinerary.scheduledArrival = at("19:35")
    assert not validate(data, rows)
    home.itinerary.scheduledArrival = at("19:36")
    assert validate(data, rows) == ["C1: arrival risk"]
    with pytest.raises(ValidationError):
        type(wave).model_validate(dict(wave.model_dump(), mealStart=at("22:00")))
