"""Day 1 feasibility probe. Accept only a single unlocked wave."""
from ortools.sat.python import cp_model

from shared.models import Assignment, Snapshot


def handler(event, context=None):
    data = Snapshot.model_validate(event)
    if len(data.waves) != 1 or data.locks or data.conflicts:
        raise ValueError("Expected an unlocked single-wave smoke fixture without conflicts")
    wave = data.waves[0]
    tables = [t for t in data.tables if not t.reserve and t.perWaveReadiness[wave.id]]
    groups = [(h, c) for h in data.households if h.confirmationStatus == "CONFIRMED" for c in h.seatingClusters]
    if len(groups) > 12 or len(tables) > 12:
        raise ValueError("Smoke fixture too large")
    model = cp_model.CpModel()
    selected = {(c.id, t.id): model.new_bool_var(f"{c.id}_{t.id}") for _, c in groups for t in tables}
    for _, c in groups:
        model.add_exactly_one(selected[c.id, t.id] for t in tables)
    for t in tables:
        model.add(sum(len(c.members) * selected[c.id, t.id] for _, c in groups) <= t.capacity)
        model.add(sum(c.wheelchairs * selected[c.id, t.id] for _, c in groups) <= t.accessiblePositions)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 2.0
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 42
    status = solver.solve(model)
    rows = []
    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        for h, c in groups:
            chosen = next(t for t in tables if solver.value(selected[c.id, t.id]))
            rows.append(Assignment(clusterId=c.id, householdId=h.id, table=chosen.id,
                                   wave=wave.id, status="SEATED").model_dump())
    return {"status": solver.status_name(status), "assignments": rows, "solveSeconds": solver.wall_time}
