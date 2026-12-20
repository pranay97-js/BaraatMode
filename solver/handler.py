"""Full multi-wave deterministic OR-Tools CP-SAT seating solver Lambda handler."""
from datetime import timedelta
import time
from typing import Any

from ortools.sat.python import cp_model
from pydantic import BaseModel, Field, ValidationError

from shared.clocks import FixtureClock
from shared.models import Assignment, Instant, Placement, Snapshot
from shared.travel import assess_cluster_exit, is_wave_frozen
from shared.validator import IndependentConstraintValidator


class SolverRequest(BaseModel):
    snapshot: Snapshot
    previousAssignments: list[Assignment] = Field(default_factory=list)
    timeLimitSeconds: float = Field(default=2.0, gt=0.0, le=30.0)
    randomSeed: int = 42
    numWorkers: int = Field(default=1, ge=1, le=8)
    fixtureNow: Instant | None = None


def _parse_request(event: dict[str, Any]) -> SolverRequest:
    if "snapshot" in event:
        return SolverRequest.model_validate(event)
    return SolverRequest(snapshot=Snapshot.model_validate(event))


def handler(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    """Solve multi-wave seating with bounded CP-SAT and explicit infeasibility diagnostics."""
    t0 = time.perf_counter()
    try:
        req = _parse_request(event)
    except ValidationError as exc:
        elapsed = time.perf_counter() - t0
        return {
            "status": "INVALID_MODEL",
            "assignments": [],
            "solveSeconds": elapsed,
            "solveMillis": int(round(elapsed * 1000)),
            "metrics": {
                "seatedGuests": 0,
                "totalGuests": 0,
                "seatedClusters": 0,
                "unresolvedClusters": 0,
                "movedClusters": 0,
                "churnProvenOptimal": False,
            },
            "infeasibilityReasons": [str(exc)],
        }

    snapshot = req.snapshot
    groups = [
        (h, c)
        for h in snapshot.households
        if h.confirmationStatus == "CONFIRMED"
        for c in h.seatingClusters
    ]
    total_guests = sum(len(c.members) for _, c in groups)
    prev_map = {
        a.clusterId: (a.wave, a.table)
        for a in req.previousAssignments
        if a.status == "SEATED" and a.wave and a.table
    }
    clock = FixtureClock(now=req.fixtureNow) if req.fixtureNow else None
    frozen_waves = {w.id for w in snapshot.waves if clock and is_wave_frozen(w, clock)}
    # A fully seated valid incumbent already achieves maximum coverage and
    # zero moves. Only its existing placements can tie both objectives.
    keep_incumbent = (
        len(prev_map) == len(groups)
        and not IndependentConstraintValidator.validate(snapshot, req.previousAssignments)
    )
    wave_order = {w.id: idx for idx, w in enumerate(snapshot.waves)}

    model = cp_model.CpModel()
    eligible: dict[tuple[str, str, str], cp_model.IntVar] = {}
    unassigned: dict[str, cp_model.IntVar] = {}
    ineligible_reasons: dict[str, list[str]] = {}
    lock_errors: list[str] = []
    cap_vars: dict[tuple[str, str], list[cp_model.IntVar]] = {}
    cap_weights: dict[tuple[str, str], list[int]] = {}
    acc_vars: dict[tuple[str, str], list[cp_model.IntVar]] = {}
    acc_weights: dict[tuple[str, str], list[int]] = {}
    table_by_id = {t.id: t for t in snapshot.tables}
    cluster_exit_cache: dict[tuple[str, str], bool] = {}

    for h, c in groups:
        unassigned[c.id] = model.new_bool_var(f"unassigned_{c.id}")
        reasons: list[str] = []
        lock = snapshot.locks.get(c.id)
        previous = prev_map.get(c.id)
        if keep_incumbent and previous:
            lock = Placement(wave=previous[0], table=previous[1])
        if previous and previous[0] in frozen_waves:
            frozen = Placement(wave=previous[0], table=previous[1])
            if lock and lock != frozen:
                lock_errors.append(f"{c.id}: lock conflicts with frozen assignment")
                model.add(False)
            lock = frozen

        for w in snapshot.waves:
            if not lock:
                if h.itinerary:
                    latest = h.itinerary.etaBounds[1] if h.itinerary.etaBounds else h.itinerary.scheduledArrival
                    if latest + timedelta(minutes=h.itinerary.transferMinutes) > w.cutoff:
                        reasons.append("misses wave cutoff")
                        continue
                exit_ok = cluster_exit_cache.get((c.id, w.id))
                if exit_ok is None:
                    exit_ok = assess_cluster_exit(h, c, w)["compatible"]
                    cluster_exit_cache[c.id, w.id] = exit_ok
                if not exit_ok:
                    reasons.append("return deadline too early")
                    continue

            for t in snapshot.tables:
                if lock:
                    if (w.id, t.id) == (lock.wave, lock.table):
                        if t.reserve or not t.perWaveReadiness.get(w.id, False):
                            reasons.append("table unavailable")
                            lock_errors.append(f"{c.id}: locked table {w.id}/{t.id} unavailable")
                        elif len(c.members) > t.capacity:
                            reasons.append("contiguous capacity missing")
                            lock_errors.append(f"{c.id}: locked table {t.id} capacity exceeded")
                        elif c.wheelchairs > t.accessiblePositions:
                            reasons.append("no accessible table")
                            lock_errors.append(f"{c.id}: locked table {t.id} lacks accessibility")
                        else:
                            v = model.new_bool_var(f"x_{c.id}_{w.id}_{t.id}")
                            eligible[c.id, w.id, t.id] = v
                            cap_vars.setdefault((w.id, t.id), []).append(v)
                            cap_weights.setdefault((w.id, t.id), []).append(len(c.members))
                            if c.wheelchairs > 0:
                                acc_vars.setdefault((w.id, t.id), []).append(v)
                                acc_weights.setdefault((w.id, t.id), []).append(c.wheelchairs)
                    continue

                if t.reserve or not t.perWaveReadiness.get(w.id, False):
                    reasons.append("table unavailable")
                    continue
                if len(c.members) > t.capacity:
                    reasons.append("contiguous capacity missing")
                    continue
                if c.wheelchairs > t.accessiblePositions:
                    reasons.append("no accessible table")
                    continue

                v = model.new_bool_var(f"x_{c.id}_{w.id}_{t.id}")
                eligible[c.id, w.id, t.id] = v
                cap_vars.setdefault((w.id, t.id), []).append(v)
                cap_weights.setdefault((w.id, t.id), []).append(len(c.members))
                if c.wheelchairs > 0:
                    acc_vars.setdefault((w.id, t.id), []).append(v)
                    acc_weights.setdefault((w.id, t.id), []).append(c.wheelchairs)

        ineligible_reasons[c.id] = sorted(set(reasons)) or ["no eligible table"]
        vars_for_c = [
            eligible[c.id, w.id, t.id]
            for w in snapshot.waves
            for t in snapshot.tables
            if (c.id, w.id, t.id) in eligible
        ]
        if lock:
            if vars_for_c:
                model.add(vars_for_c[0] == 1)
            else:
                model.add(unassigned[c.id] == 1)
                model.add(unassigned[c.id] == 0)
            model.add(unassigned[c.id] == 0)
        else:
            model.add_exactly_one(vars_for_c + [unassigned[c.id]])

    for w in snapshot.waves:
        for t in snapshot.tables:
            key = (w.id, t.id)
            if key in cap_vars:
                model.add(cp_model.LinearExpr.weighted_sum(cap_vars[key], cap_weights[key]) <= t.capacity)
            if key in acc_vars:
                model.add(cp_model.LinearExpr.weighted_sum(acc_vars[key], acc_weights[key]) <= t.accessiblePositions)

    for rule in snapshot.conflicts:
        for w in snapshot.waves:
            for t1 in snapshot.tables:
                v1 = eligible.get((rule.left, w.id, t1.id))
                if v1 is None:
                    continue
                for t2 in snapshot.tables:
                    v2 = eligible.get((rule.right, w.id, t2.id))
                    if v2 is None:
                        continue
                    is_adj = t2.id in t1.adjacentIds or t1.id in t2.adjacentIds
                    if (rule.rule == "not_same_table" and t1.id == t2.id) or (
                        rule.rule == "not_adjacent_table" and is_adj
                    ):
                        model.add(v1 + v2 <= 1)

    # Complete 0/1 warm-start hints: prefer previous valid placement, else greedy feasible fit
    hint_cap: dict[tuple[str, str], int] = {}
    hint_acc: dict[tuple[str, str], int] = {}
    hinted_choice: dict[str, tuple[str, str]] = {}
    for _, c in groups:
        chosen = prev_map.get(c.id)
        if chosen and (c.id, chosen[0], chosen[1]) in eligible:
            t_obj = table_by_id[chosen[1]]
            used_cap = hint_cap.get(chosen, 0)
            used_acc = hint_acc.get(chosen, 0)
            if used_cap + len(c.members) <= t_obj.capacity and used_acc + c.wheelchairs <= t_obj.accessiblePositions:
                hinted_choice[c.id] = chosen
                hint_cap[chosen] = used_cap + len(c.members)
                hint_acc[chosen] = used_acc + c.wheelchairs
                continue
        if not snapshot.conflicts:
            for w in snapshot.waves:
                placed_hint = False
                for t in snapshot.tables:
                    if (c.id, w.id, t.id) not in eligible:
                        continue
                    key = (w.id, t.id)
                    if hint_cap.get(key, 0) + len(c.members) <= t.capacity and hint_acc.get(key, 0) + c.wheelchairs <= t.accessiblePositions:
                        hinted_choice[c.id] = key
                        hint_cap[key] = hint_cap.get(key, 0) + len(c.members)
                        hint_acc[key] = hint_acc.get(key, 0) + c.wheelchairs
                        placed_hint = True
                        break
                if placed_hint:
                    break

    for _, c in groups:
        chosen = hinted_choice.get(c.id)
        model.add_hint(unassigned[c.id], 0 if chosen else 1)
    for (cid, wid, tid), var in eligible.items():
        model.add_hint(var, 1 if hinted_choice.get(cid) == (wid, tid) else 0)

    # Lexicographic objective:
    # Each tier outweighs the entire possible contribution of the lower tiers.
    move_cost = len(groups) * (10 + len(snapshot.waves) - 1) + 1
    guest_cost = (len(groups) + 1) * move_cost
    obj_vars: list[cp_model.IntVar] = []
    obj_weights: list[int] = []
    for _, c in groups:
        obj_vars.append(unassigned[c.id])
        obj_weights.append(guest_cost * len(c.members) + (move_cost if c.id in prev_map else 0))
        for w in snapshot.waves:
            for t in snapshot.tables:
                var = eligible.get((c.id, w.id, t.id))
                if var is None:
                    continue
                weight = wave_order[w.id]
                if c.id in prev_map and prev_map[c.id] != (w.id, t.id):
                    weight += move_cost
                if c.requiresHeated and t.zone != "HEATED":
                    weight += 10
                if weight > 0:
                    obj_vars.append(var)
                    obj_weights.append(weight)
    model.minimize(cp_model.LinearExpr.weighted_sum(obj_vars, obj_weights))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = req.timeLimitSeconds
    solver.parameters.num_search_workers = req.numWorkers
    solver.parameters.random_seed = req.randomSeed
    if len(eligible) > 1000:
        # Avoid >2s O(n^3) knapsack probing in presolve on large 400-person models
        solver.parameters.cp_model_presolve = False
    status = solver.solve(model)
    status_name = solver.status_name(status)
    elapsed_sec = time.perf_counter() - t0

    assignments: list[Assignment] = []
    seated_guests = 0
    moved = 0
    unresolved = 0

    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        for h, c in groups:
            placed = next(
                (
                    (w.id, t.id)
                    for w in snapshot.waves
                    for t in snapshot.tables
                    if (c.id, w.id, t.id) in eligible and solver.value(eligible[c.id, w.id, t.id])
                ),
                None,
            )
            if placed:
                seated_guests += len(c.members)
                if c.id in prev_map and prev_map[c.id] != placed:
                    moved += 1
                assignments.append(
                    Assignment(
                        clusterId=c.id,
                        householdId=h.id,
                        wave=placed[0],
                        table=placed[1],
                        status="SEATED",
                    )
                )
            else:
                unresolved += 1
                if c.id in prev_map:
                    moved += 1
                reason = ", ".join(ineligible_reasons.get(c.id, ["no eligible table"]))
                assignments.append(
                    Assignment(
                        clusterId=c.id,
                        householdId=h.id,
                        status="UNRESOLVED",
                        reason=reason,
                    )
                )
        infeasibility_reasons: list[str] = []
    else:
        infeasibility_reasons = lock_errors or [f"Solver finished with status {status_name}"]

    return {
        "status": status_name,
        "assignments": [a.model_dump(mode="json") for a in assignments],
        "solveSeconds": elapsed_sec,
        "solveMillis": int(round(elapsed_sec * 1000)),
        "metrics": {
            "seatedGuests": seated_guests,
            "totalGuests": total_guests,
            "seatedClusters": len(groups) - unresolved if assignments else 0,
            "unresolvedClusters": unresolved if assignments else len(groups),
            "movedClusters": moved,
            "churnProvenOptimal": status_name == "OPTIMAL",
        },
        "infeasibilityReasons": infeasibility_reasons,
    }
