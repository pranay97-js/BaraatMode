from collections import Counter
from datetime import timedelta

from shared.models import Assignment, Record, Snapshot


class ValidationResult(Record):
    errors: list[str]
    lockedExceptions: list[str]


class IndependentConstraintValidator:
    @staticmethod
    def validate(snapshot: Snapshot, assignments: list[Assignment]) -> list[str]:
        return IndependentConstraintValidator.validate_with_exceptions(snapshot, assignments).errors

    @staticmethod
    def validate_with_exceptions(snapshot: Snapshot, assignments: list[Assignment]) -> ValidationResult:
        exceptions = []
        waves = {w.id: w for w in snapshot.waves}
        tables = {t.id: t for t in snapshot.tables}
        clusters = {c.id: (h, c) for h in snapshot.households if h.confirmationStatus == "CONFIRMED"
                    for c in h.seatingClusters}
        errors = []
        seen = set()
        placements = {}
        seats = Counter()
        spaces = Counter()
        for row in assignments:
            cid = row.clusterId
            if cid in seen or cid not in clusters:
                errors.append(f"{cid}: duplicate or unknown cluster")
                continue
            seen.add(cid)
            home, cluster = clusters[cid]
            if row.householdId != home.id:
                errors.append(f"{cid}: household mismatch")
            lock = snapshot.locks.get(cid)
            if lock and (lock.wave, lock.table) != (row.wave, row.table):
                errors.append(f"{cid}: locked placement changed")
            if row.status == "UNRESOLVED":
                continue
            if row.table not in tables or row.wave not in waves:
                errors.append(f"{cid}: unknown placement")
                continue
            table, wave = tables[row.table], waves[row.wave]
            if table.reserve or not table.perWaveReadiness[row.wave]:
                errors.append(f"{cid}: table unavailable")
            key = (row.wave, row.table)
            placements[cid] = key
            seats[key] += len(cluster.members)
            spaces[key] += cluster.wheelchairs
            trip = home.itinerary
            held = lock and (lock.wave, lock.table) == key
            timing = exceptions if held else errors
            if trip:
                latest = trip.etaBounds[1] if trip.etaBounds else trip.scheduledArrival
                if latest + timedelta(minutes=trip.transferMinutes) > wave.cutoff:
                    timing.append(f"{cid}: arrival risk")
            for group in home.departureSubgroups:
                if group.departure and set(group.members).intersection(cluster.members):
                    margin = group.transferMinutes + group.boardingMinutes + wave.exitMinutes
                    if wave.mealEnd + timedelta(minutes=margin) > group.departure:
                        timing.append(f"{cid}: return conflict")
                        break
        for cid in clusters.keys() - seen:
            errors.append(f"{cid}: missing outcome")
        for key in seats:
            table = tables[key[1]]
            if seats[key] > table.capacity:
                errors.append(f"{key}: capacity exceeded")
            if spaces[key] > table.accessiblePositions:
                errors.append(f"{key}: insufficient accessible spaces")
        for rule in snapshot.conflicts:
            left = placements.get(rule.left)
            right = placements.get(rule.right)
            if not left or not right or left[0] != right[0]:
                continue
            a, b = left[1], right[1]
            adjacent = b in tables[a].adjacentIds or a in tables[b].adjacentIds
            if (rule.rule == "not_same_table" and a == b) or (rule.rule == "not_adjacent_table" and adjacent):
                errors.append(f"{rule.left}/{rule.right}: {rule.rule}")
        return ValidationResult(errors=errors, lockedExceptions=exceptions)
