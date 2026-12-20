from datetime import datetime, timedelta

from shared.models import Assignment, Cluster, Departure, Household, Itinerary, Snapshot, Table, Wave


def at(time):
    return datetime.fromisoformat(f"2026-12-19T{time}:00+05:30")


def page12(*, delayed=False, alternate=False):
    ids = ["P1", "P2", "P3", "P4"]
    arrival = at("19:00")
    bounds = (at("20:05"), at("20:25")) if delayed else (arrival, arrival)
    return Household(
        id="H1", displayLabel="Demo family 1", groupSize=4, confirmationStatus="CONFIRMED",
        itinerary=Itinerary(origin="Demo City", serviceId="DEMO1", scheduledDeparture=at("14:00"), scheduledArrival=arrival,
                            etaBounds=bounds, transferMinutes=20),
        departureSubgroups=[
            Departure(members=ids[:2], departure=at("22:45" if alternate else "22:15"),
                      transferMinutes=25, boardingMinutes=25),
            Departure(members=ids[2:], departure=at("08:00") + timedelta(days=1),
                      transferMinutes=25, boardingMinutes=25),
        ],
        seatingClusters=[Cluster(id="C1", members=ids, wheelchairs=1)],
    )


def wedding(*, benchmark=False):
    count = 100 if benchmark else 12
    waves = [Wave(id="W1", cutoff=at("19:55"), mealEnd=at("20:25")),
             Wave(id="W2", cutoff=at("20:55"), mealEnd=at("21:35"))]
    tables = []
    households = [page12()]
    plan = []
    for i in range(count // 2):
        tables.append(Table(
            id=f"T{i}", capacity=8, accessiblePositions=1 if i % 3 == 0 else 0,
            zone="HEATED" if i % 3 == 0 else "STANDARD",
            adjacentIds=[f"T{j}" for j in [i - 1, i + 1] if 0 <= j < count // 2],
            perWaveReadiness={"W1": True, "W2": True},
        ))
    for i in range(count):
        if i:
            members = [f"P{4*i+j}" for j in range(1, 5)]
            households.append(Household(
                id=f"H{i+1}", displayLabel=f"Demo family {i+1}", groupSize=4,
                confirmationStatus="CONFIRMED", itinerary=None,
                departureSubgroups=[Departure(members=members, departure=None, transferMinutes=0, boardingMinutes=0)],
                seatingClusters=[Cluster(id=f"C{i+1}", members=members)],
            ))
        plan.append(Assignment(householdId=f"H{i+1}", clusterId=f"C{i+1}", table=f"T{i//2}",
                               wave="W1", status="SEATED"))
    return Snapshot(waves=waves, tables=tables, households=households), plan
