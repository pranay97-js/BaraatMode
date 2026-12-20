"""Shared round-trip travel ETA, exit deadline, and wave freeze helpers."""
from datetime import datetime, timedelta
from math import floor

from shared.clocks import FixtureClock
from shared.models import Cluster, Household, Itinerary, Wave


def assess_inbound_wave(itinerary: Itinerary | None, wave: Wave, *, stale: bool = False) -> dict:
    """Evaluate venue arrival interval against a dining wave cutoff."""
    if itinerary is None:
        return {"status": "UNDECIDED", "venueEtaInterval": None}

    transfer = timedelta(minutes=itinerary.transferMinutes)
    raw_low = itinerary.etaBounds[0] if itinerary.etaBounds else itinerary.scheduledArrival
    raw_high = itinerary.etaBounds[1] if itinerary.etaBounds else itinerary.scheduledArrival
    venue_low = raw_low + transfer
    venue_high = raw_high + transfer

    if stale:
        status = "STALE"
    elif venue_high <= wave.cutoff:
        status = "ELIGIBLE"
    elif venue_low <= wave.cutoff:
        status = "AT_RISK"
    else:
        status = "MISSES_WAVE"

    return {
        "status": status,
        "venueEtaInterval": (venue_low, venue_high),
    }


def assess_cluster_exit(household: Household, cluster: Cluster, wave: Wave) -> dict:
    """Compute earliest return exit deadline and conflict/spare minutes for a cluster in a wave."""
    service_finish = wave.mealEnd + timedelta(minutes=wave.exitMinutes)
    cluster_members = set(cluster.members)
    earliest_exit: datetime | None = None

    for group in household.departureSubgroups:
        if group.departure and cluster_members.intersection(group.members):
            exit_deadline = group.departure - timedelta(minutes=group.transferMinutes + group.boardingMinutes)
            if earliest_exit is None or exit_deadline < earliest_exit:
                earliest_exit = exit_deadline

    if earliest_exit is None:
        return {
            "exitDeadline": None,
            "conflictMinutes": 0,
            "spareMinutes": None,
            "compatible": True,
        }

    delta_minutes = floor((earliest_exit - service_finish).total_seconds() / 60)
    conflict_minutes = max(0, -delta_minutes)
    spare_minutes = max(0, delta_minutes)
    return {
        "exitDeadline": earliest_exit,
        "conflictMinutes": conflict_minutes,
        "spareMinutes": spare_minutes,
        "compatible": conflict_minutes == 0,
    }


def is_wave_frozen(wave: Wave, clock: FixtureClock) -> bool:
    """Return True when the fixture clock has reached or passed the wave freeze window."""
    anchor = wave.mealStart or wave.cutoff
    freeze_at = anchor - timedelta(minutes=wave.freezeMinutes)
    return clock.now >= freeze_at
