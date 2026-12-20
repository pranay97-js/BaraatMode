import { AlertTriangle, Clock, TrainFront } from "lucide-react";
import { useHostData } from "../context/HostDataContext";
import { Button, StatusBadge } from "../components/ui/Primitives";
import { formatIst } from "../lib/format";

export default function TravelMonitorPage() {
  const { dash, triggerReplay } = useHostData();
  const rail = dash?.railStatus;
  const households = dash?.households ?? [];
  const trackedHouseholds = households.filter((h: any) => h.itinerary);

  return (
    <div className="flex flex-col gap-gutter-lg max-w-[1280px]">
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <p className="font-label text-label-sm text-warning uppercase">Corridor Intelligence · Simulated Rail Replay</p>
          <h1 className="font-headline text-headline-lg text-on-surface">Travel Monitor &amp; Service 12002 / DEMO1</h1>
        </div>
        <StatusBadge tone="info" icon={<TrainFront className="w-3.5 h-3.5" />}>
          Synthetic Replay Data · No Live IRCTC Feed
        </StatusBadge>
      </div>

      <div className="flex flex-wrap gap-gutter-sm">
        <Button variant="secondary" onClick={() => triggerReplay("late-train-2215")}>Replay 22:15 Fog Delay</Button>
        <Button variant="secondary" onClick={() => triggerReplay("late-train-2245")}>Replay 22:45 Alternate Fixture</Button>
        <Button variant="secondary" onClick={() => triggerReplay("stale-telemetry-90m")}>Replay 90m Stale Silence</Button>
      </div>

      {/* Rail Status Card */}
      <section className="rounded-lg border border-outline bg-surface-white p-gutter-lg">
        <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline pb-gutter-sm">
          <div>
            <h2 className="font-title text-title-lg text-on-surface">
              Service {rail?.serviceId ?? "DEMO1"} ({rail?.serviceDate ?? "2026-12-19"})
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Source: {rail?.source ?? "SYNTHETIC_FIXTURE"} · Provider Event: {rail?.providerEventId ?? "Initial Schedule"}
            </p>
          </div>
          <div className="flex items-center gap-gutter-sm">
            <StatusBadge
              tone={rail?.validity === "STALE" ? "warning" : rail?.status === "DELAYED" ? "error" : "success"}
              icon={rail?.validity === "STALE" ? <AlertTriangle className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
            >
              {rail ? `${rail.status} · ${rail.validity}` : "ON_TIME · SCHEDULED"}
            </StatusBadge>
          </div>
        </div>

        <div className="mt-gutter-md grid gap-gutter-md sm:grid-cols-3 text-sm">
          <div className="rounded border border-outline bg-surface p-gutter-md">
            <p className="font-label text-label-sm text-on-surface-variant uppercase">Observed At (Fixture)</p>
            <p className="mt-1 font-mono text-mono-md">{rail ? formatIst(rail.observedAt) : "17:00 IST"}</p>
          </div>
          <div className="rounded border border-outline bg-surface p-gutter-md">
            <p className="font-label text-label-sm text-on-surface-variant uppercase">Station ETA Interval</p>
            <p className="mt-1 font-mono text-mono-md">
              {rail?.etaBounds ? `${formatIst(rail.etaBounds[0])} – ${formatIst(rail.etaBounds[1])}` : "19:00 IST (Scheduled)"}
            </p>
          </div>
          <div className="rounded border border-outline bg-surface p-gutter-md">
            <p className="font-label text-label-sm text-on-surface-variant uppercase">Wave Eligibility Rule</p>
            <p className="mt-1 font-body text-body-md">W1 cutoff 19:55 · W2 cutoff 20:55</p>
          </div>
        </div>
      </section>

      {/* Affected Households */}
      <section className="rounded-lg border border-outline bg-surface-white p-gutter-lg">
        <h2 className="font-title text-title-md text-on-surface mb-gutter-md">Tracked Households ({trackedHouseholds.length})</h2>
        <div className="space-y-gutter-sm">
          {trackedHouseholds.map((h: any) => (
            <div key={h.id} className="rounded-lg border border-outline bg-surface p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
              <div>
                <div className="font-title text-title-sm">{h.displayLabel} ({h.id}) · {h.groupSize} guests</div>
                <div className="font-mono text-xs text-on-surface-variant mt-0.5">
                  Service {h.itinerary.serviceId} ({h.itinerary.origin}) · Transfer +{h.itinerary.transferMinutes}m
                </div>
              </div>
              <div className="font-mono text-xs">
                {h.itinerary.etaBounds
                  ? `Station ${formatIst(h.itinerary.etaBounds[0])}–${formatIst(h.itinerary.etaBounds[1])}`
                  : `Scheduled ${formatIst(h.itinerary.scheduledArrival)}`}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
