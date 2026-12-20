"""Full multi-wave solver, travel helper, and 400-person benchmark tests."""
from datetime import timedelta

from fixtures.wedding import at, page12, wedding
from shared.clocks import FixtureClock
from shared.models import Assignment, Cluster, Household, Itinerary, Placement, Snapshot, Wave
from shared.travel import assess_cluster_exit, assess_inbound_wave, is_wave_frozen
from shared.validator import IndependentConstraintValidator
from solver.handler import handler


def test_travel_helpers_inbound_exit_and_freeze():
    w1 = Wave(id="W1", cutoff=at("19:55"), mealStart=at("19:30"), mealEnd=at("20:25"), freezeMinutes=60)
    w2 = Wave(id="W2", cutoff=at("20:55"), mealStart=at("21:00"), mealEnd=at("21:35"), freezeMinutes=60)

    assert assess_inbound_wave(None, w1)["status"] == "UNDECIDED"

    eligible_trip = Itinerary(origin="NDLS", serviceId="DEMO1", scheduledArrival=at("19:00"), etaBounds=(at("19:00"), at("19:15")), transferMinutes=20)
    assert assess_inbound_wave(eligible_trip, w1)["status"] == "ELIGIBLE"
    assert assess_inbound_wave(eligible_trip, w1, stale=True)["status"] == "STALE"

    risk_trip = Itinerary(origin="NDLS", serviceId="DEMO1", scheduledArrival=at("19:00"), etaBounds=(at("19:25"), at("19:45")), transferMinutes=20)
    assert assess_inbound_wave(risk_trip, w1)["status"] == "AT_RISK"

    late_trip = Itinerary(origin="NDLS", serviceId="DEMO1", scheduledArrival=at("19:00"), etaBounds=(at("20:05"), at("20:25")), transferMinutes=20)
    assert assess_inbound_wave(late_trip, w1)["status"] == "MISSES_WAVE"
    assert assess_inbound_wave(late_trip, w2)["status"] == "ELIGIBLE"

    hh_2215 = page12(delayed=True, alternate=False)
    exit_2215 = assess_cluster_exit(hh_2215, hh_2215.seatingClusters[0], w2)
    assert exit_2215["conflictMinutes"] == 10
    assert exit_2215["compatible"] is False

    hh_2245 = page12(delayed=True, alternate=True)
    exit_2245 = assess_cluster_exit(hh_2245, hh_2245.seatingClusters[0], w2)
    assert exit_2245["conflictMinutes"] == 0
    assert exit_2245["spareMinutes"] == 20
    assert exit_2245["compatible"] is True

    assert is_wave_frozen(w1, FixtureClock(now=at("18:29"))) is False
    assert is_wave_frozen(w1, FixtureClock(now=at("18:30"))) is True


def test_full_solver_seeded_and_page12_branches():
    snap, plan = wedding(benchmark=False)
    res = handler({"snapshot": snap.model_dump(mode="json"), "previousAssignments": [a.model_dump(mode="json") for a in plan]})
    assert res["status"] == "OPTIMAL"
    assert res["metrics"]["seatedGuests"] == 48
    assert res["metrics"]["totalGuests"] == 48
    assert res["metrics"]["movedClusters"] == 0
    parsed = [Assignment.model_validate(a) for a in res["assignments"]]
    assert IndependentConstraintValidator.validate(snap, parsed) == []

    # Page 12 delayed + 22:15 return -> C1 misses W1 and has 10m conflict on W2 -> explicit UNRESOLVED
    snap_2215 = Snapshot(
        waves=snap.waves,
        tables=snap.tables,
        households=[page12(delayed=True, alternate=False)] + snap.households[1:],
    )
    res_2215 = handler({"snapshot": snap_2215.model_dump(mode="json")})
    assert res_2215["status"] in ("OPTIMAL", "FEASIBLE")
    c1_2215 = next(a for a in res_2215["assignments"] if a["clusterId"] == "C1")
    assert c1_2215["status"] == "UNRESOLVED"
    assert "return deadline too early" in (c1_2215["reason"] or "")
    assert IndependentConstraintValidator.validate(snap_2215, [Assignment.model_validate(a) for a in res_2215["assignments"]]) == []

    # Page 12 delayed + 22:45 return -> C1 seated cleanly in W2
    snap_2245 = Snapshot(
        waves=snap.waves,
        tables=snap.tables,
        households=[page12(delayed=True, alternate=True)] + snap.households[1:],
    )
    res_2245 = handler({"snapshot": snap_2245.model_dump(mode="json")})
    c1_2245 = next(a for a in res_2245["assignments"] if a["clusterId"] == "C1")
    assert c1_2245["status"] == "SEATED"
    assert c1_2245["wave"] == "W2"
    assert IndependentConstraintValidator.validate(snap_2245, [Assignment.model_validate(a) for a in res_2245["assignments"]]) == []


def test_full_solver_invalid_and_infeasible_lock():
    bad = handler({"snapshot": {"waves": []}})
    assert bad["status"] == "INVALID_MODEL"
    assert bad["infeasibilityReasons"]

    snap, _ = wedding(benchmark=False)
    # Lock C1 (which requires 1 wheelchair) onto T1 (which has accessiblePositions=0) -> INFEASIBLE
    locked_snap = Snapshot(
        waves=snap.waves,
        tables=snap.tables,
        households=snap.households,
        locks={"C1": Placement(wave="W1", table="T1")},
    )
    res = handler({"snapshot": locked_snap.model_dump(mode="json")})
    assert res["status"] == "INFEASIBLE"
    assert any("lacks accessibility" in r for r in res["infeasibilityReasons"])


def test_frozen_previous_assignment_survives_delay():
    snapshot, previous = wedding()
    snapshot.households[0] = page12(delayed=True, alternate=True)
    result = handler(dict(snapshot=snapshot.model_dump(mode="json"), fixtureNow=at("19:30"),
                          previousAssignments=[a.model_dump() for a in previous]))
    assert result["assignments"][0] == previous[0].model_dump()


def test_subminute_return_conflict():
    snapshot, _ = wedding()
    home = page12(delayed=True, alternate=True)
    home.departureSubgroups[0].departure = at("22:25") - timedelta(seconds=15)
    snapshot.households[0] = home
    result = handler(snapshot.model_dump(mode="json"))
    rows = [Assignment(**row) for row in result["assignments"]]
    assert rows[0].status == "UNRESOLVED"
    assert IndependentConstraintValidator.validate(snapshot, rows) == []


def test_400_person_benchmark():
    snap, prev = wedding(benchmark=True)
    res = handler({
        "snapshot": snap.model_dump(mode="json"),
        "previousAssignments": [a.model_dump(mode="json") for a in prev],
        "timeLimitSeconds": 2.0,
        "randomSeed": 42,
        "numWorkers": 1,
    })
    assert res["status"] in ("OPTIMAL", "FEASIBLE")
    assert res["metrics"]["totalGuests"] == 400
    assert res["metrics"]["seatedGuests"] == 400
    assert res["metrics"]["movedClusters"] == 0
    assert res["solveMillis"] <= 2500
    parsed = [Assignment.model_validate(a) for a in res["assignments"]]
    assert IndependentConstraintValidator.validate(snap, parsed) == []
    print(
        f"\n[400-PERSON BENCHMARK] status={res['status']} solveMillis={res['solveMillis']}ms "
        f"seated={res['metrics']['seatedGuests']}/{res['metrics']['totalGuests']} "
        f"moved={res['metrics']['movedClusters']}"
    )
