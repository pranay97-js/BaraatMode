import { useState } from "react";
import { AlertCircle, ShieldCheck, Ticket, Users } from "lucide-react";
import { Button } from "../components/ui/Primitives";
import { useHostData } from "../context/HostDataContext";
import { formatIstTime } from "../lib/format";

function pctOfWindow(ms: number, windowStartMs: number, windowSpanMs = 180 * 60000): number {
  return Math.max(0, Math.min(100, ((ms - windowStartMs) / windowSpanMs) * 100));
}

export default function ReturnTimelinePage() {
  const { dash, triggerReplay, seedOrReset } = useHostData();
  const [busy, setBusy] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);

  const h1 =
    dash?.households?.find((h: any) => h.id === "H1") ??
    dash?.households?.find((h: any) => h.departureSubgroups?.[0]?.departure);
  const w2 = dash?.waves?.find((w: any) => w.id === "W2") ?? dash?.waves?.[0];
  const rail = dash?.railStatus;

  if (!dash || !h1 || !w2) {
    return (
      <div className="bg-surface-white border border-outline rounded-lg p-gutter-xl text-center max-w-xl mx-auto">
        <h1 className="font-headline text-headline-md">No Return Timeline Data</h1>
        <p className="mt-2 font-body text-body-md text-on-surface-variant">
          Seed the demo wedding to inspect confirmed Wave 2 dinner and return-departure calculations.
        </p>
        <div className="mt-4">
          <Button onClick={() => seedOrReset(false)}>Seed Demo Wedding</Button>
        </div>
      </div>
    );
  }

  // Compute all timeline metrics strictly from confirmed backend data
  const sg0 = h1.departureSubgroups?.[0];
  const stationBounds: [string, string] | null =
    rail?.etaBounds ?? h1.itinerary?.etaBounds ?? null;
  const origStationIso = h1.itinerary?.scheduledArrival ?? rail?.scheduledArrival;
  const inboundTransferMin = h1.itinerary?.transferMinutes ?? 20;

  const origVenueMs = origStationIso
    ? new Date(origStationIso).getTime() + inboundTransferMin * 60000
    : null;
  const revVenueStartMs = stationBounds
    ? new Date(stationBounds[0]).getTime() + inboundTransferMin * 60000
    : origVenueMs;
  const revVenueEndMs = stationBounds
    ? new Date(stationBounds[1]).getTime() + inboundTransferMin * 60000
    : origVenueMs;

  const waveStartMs = w2.mealStart
    ? new Date(w2.mealStart).getTime()
    : new Date(w2.cutoff).getTime() + 5 * 60000;
  const waveEndMs = new Date(w2.mealEnd).getTime();

  // Anchor the 3-hour (180m) chart window starting 60 mins before Wave 2 start (20:00 IST for 21:00 Wave 2)
  const windowStartMs = waveStartMs - 60 * 60000;

  const depMs = sg0?.departure ? new Date(sg0.departure).getTime() : null;
  const retTransferMin = sg0?.transferMinutes ?? 25;
  const retBoardMin = sg0?.boardingMinutes ?? 25;
  const latestExitMs = depMs !== null ? depMs - (retTransferMin + retBoardMin) * 60000 : null;
  const marginMins = latestExitMs !== null ? Math.round((latestExitMs - waveEndMs) / 60000) : 0;
  const isConflict = latestExitMs !== null && marginMins < 0;
  const conflictMins = Math.abs(marginMins);

  const wheelchairs = (h1.seatingClusters ?? []).reduce((s: number, c: any) => s + (c.wheelchairs ?? 0), 0);

  async function runReplay(fixtureEventId: "late-train-2215" | "late-train-2245") {
    setBusy(true);
    setReplayError(null);
    const ok = await triggerReplay(fixtureEventId);
    setBusy(false);
    if (!ok) {
      setReplayError(`Replay "${fixtureEventId}" failed — preserved prior confirmed timeline.`);
    }
  }

  return (
    <div className="flex flex-col gap-gutter-lg max-w-[1280px]">
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <p className="font-label text-label-sm text-warning uppercase">
            Confirmed Backend Calculation • {h1.displayLabel} ({h1.id})
          </p>
          <h1 className="font-headline text-headline-lg text-on-surface">Return Departure Deadline Timeline</h1>
        </div>

        <div role="group" aria-label="Return departure fixture" className="inline-flex rounded bg-surface-container p-0.5 border border-outline">
          <button
            type="button"
            disabled={busy}
            onClick={() => runReplay("late-train-2215")}
            className={`px-gutter-md py-1.5 rounded-sm font-label text-label-md ${
              isConflict ? "bg-primary text-on-primary" : "text-on-surface-variant"
            }`}
          >
            22:15 Departure (Conflict)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => runReplay("late-train-2245")}
            className={`px-gutter-md py-1.5 rounded-sm font-label text-label-md ${
              !isConflict ? "bg-primary text-on-primary" : "text-on-surface-variant"
            }`}
          >
            22:45 Departure (Compatible)
          </button>
        </div>
      </div>

      {replayError && (
        <div role="alert" className="rounded-lg border border-error/40 bg-error-container px-gutter-md py-gutter-sm text-body-md text-on-error-container">
          {replayError}
        </div>
      )}

      {/* Headline Outcome Banner */}
      <section
        className={`rounded-lg border p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md ${
          isConflict ? "bg-error-container border-error/40 text-on-error-container" : "bg-success-container border-success/40 text-on-success-container"
        }`}
      >
        <div>
          <p className="font-label text-label-sm uppercase">
            {isConflict ? `Return Conflict Detected · ${conflictMins} Minutes` : `Compatible Window · +${marginMins} Minutes Spare`}
          </p>
          <h2 className="font-headline text-headline-md mt-0.5">
            {isConflict
              ? `Booked ${depMs ? formatIstTime(new Date(depMs).toISOString()) : "—"} IST return clashes with Wave 2 end (${formatIstTime(w2.mealEnd)} IST)`
              : `Booked ${depMs ? formatIstTime(new Date(depMs).toISOString()) : "—"} IST return clears Wave 2 dinner with ${marginMins} mins to spare`}
          </h2>
          <p className="font-body text-body-lg mt-1">
            The household must leave by {latestExitMs ? formatIstTime(new Date(latestExitMs).toISOString()) : "—"} IST to catch the {depMs ? formatIstTime(new Date(depMs).toISOString()) : "—"} train (sharedRev {dash.sharedInputRevision}).
          </p>
        </div>
        <div className="font-mono text-mono-lg font-semibold px-3 py-1.5 rounded bg-surface-white/80 text-on-surface border border-outline">
          {isConflict ? `-${conflictMins}m OVERLAP` : `+${marginMins}m MARGIN`}
        </div>
      </section>

      {/* 6-Track Horizontal Timeline */}
      <section className="bg-surface-white border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
        <div className="border-b border-outline pb-gutter-sm">
          <h3 className="font-title text-title-lg text-on-surface">Wave 2 dinner &amp; return departure timeline</h3>
          <p className="font-body text-body-md text-on-surface-variant">
            All times in IST · 180-minute window · Station transfer {retTransferMin}m + Boarding buffer {retBoardMin}m
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-gutter-md items-end">
          <div className="font-label text-label-sm text-on-surface-variant uppercase">Schedule track</div>
          <div className="relative h-6 border-b border-outline font-mono text-mono-sm text-on-surface-variant">
            {[0, 30, 60, 90, 120, 150, 180].map((offsetMin, i) => (
              <span
                key={offsetMin}
                style={i === 6 ? { right: 0 } : { left: `${(offsetMin / 180) * 100}%` }}
                className="absolute"
              >
                {formatIstTime(new Date(windowStartMs + offsetMin * 60000).toISOString())}
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-gutter-sm">
          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-gutter-md items-center">
            <div className="font-label text-label-md">1. Venue arrival</div>
            <div className="relative h-9 bg-surface border border-outline rounded">
              {revVenueStartMs !== null && revVenueEndMs !== null && (
                <div
                  style={{
                    left: `${pctOfWindow(revVenueStartMs, windowStartMs)}%`,
                    width: `${Math.max(8, pctOfWindow(revVenueEndMs, windowStartMs) - pctOfWindow(revVenueStartMs, windowStartMs))}%`,
                  }}
                  className="absolute top-1 bottom-1 rounded-sm bg-warning-container border border-warning flex items-center justify-center font-mono text-mono-sm text-on-warning-container"
                >
                  {formatIstTime(new Date(revVenueStartMs).toISOString())}–{formatIstTime(new Date(revVenueEndMs).toISOString())}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-gutter-md items-center">
            <div className="font-label text-label-md">2. Wave 2 dinner</div>
            <div className="relative h-9 bg-surface border border-outline rounded">
              <div
                style={{
                  left: `${pctOfWindow(waveStartMs, windowStartMs)}%`,
                  width: `${Math.max(10, pctOfWindow(waveEndMs, windowStartMs) - pctOfWindow(waveStartMs, windowStartMs))}%`,
                }}
                className="absolute top-1 bottom-1 rounded-sm bg-primary-container border border-primary flex items-center pl-1.5 font-mono text-mono-sm text-on-primary-container z-10"
              >
                {formatIstTime(new Date(waveStartMs).toISOString())}–{formatIstTime(new Date(waveEndMs).toISOString())}
              </div>
              {latestExitMs !== null && isConflict && (
                <div
                  title={`${conflictMins}-minute conflict`}
                  style={{
                    left: `${pctOfWindow(latestExitMs, windowStartMs)}%`,
                    width: `${Math.max(2, pctOfWindow(waveEndMs, windowStartMs) - pctOfWindow(latestExitMs, windowStartMs))}%`,
                  }}
                  className="absolute top-0 bottom-0 overlap-hatch border-x-2 border-error z-20"
                />
              )}
              {latestExitMs !== null && !isConflict && (
                <div
                  style={{
                    left: `${pctOfWindow(waveEndMs, windowStartMs)}%`,
                    width: `${Math.max(4, pctOfWindow(latestExitMs, windowStartMs) - pctOfWindow(waveEndMs, windowStartMs))}%`,
                  }}
                  className="absolute top-1 bottom-1 rounded-sm bg-success-container border border-success flex items-center justify-center font-mono text-mono-sm text-on-success-container"
                >
                  +{marginMins}m spare
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-gutter-md items-center">
            <div className="font-label text-label-md">3. Latest departure</div>
            <div className="relative h-9 bg-surface border border-outline rounded">
              {latestExitMs !== null && (
                <div
                  style={{ left: `${pctOfWindow(latestExitMs, windowStartMs)}%` }}
                  className={`absolute top-1 bottom-1 -translate-x-1/2 px-2 rounded-sm font-mono text-mono-sm flex items-center ${
                    isConflict ? "bg-error text-on-error" : "bg-success text-on-success"
                  }`}
                >
                  {formatIstTime(new Date(latestExitMs).toISOString())}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-gutter-md items-center">
            <div className="font-label text-label-md">4. Station transfer</div>
            <div className="relative h-9 bg-surface border border-outline rounded">
              {latestExitMs !== null && (
                <div
                  style={{
                    left: `${pctOfWindow(latestExitMs, windowStartMs)}%`,
                    width: `${(retTransferMin / 180) * 100}%`,
                  }}
                  className="absolute top-1 bottom-1 rounded-sm bg-surface-container border border-outline-variant flex items-center justify-center font-mono text-mono-sm"
                >
                  {retTransferMin}m
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-gutter-md items-center">
            <div className="font-label text-label-md">5. Boarding buffer</div>
            <div className="relative h-9 bg-surface border border-outline rounded">
              {latestExitMs !== null && (
                <div
                  style={{
                    left: `${pctOfWindow(latestExitMs + retTransferMin * 60000, windowStartMs)}%`,
                    width: `${(retBoardMin / 180) * 100}%`,
                  }}
                  className="absolute top-1 bottom-1 rounded-sm bg-info-container border border-info/40 flex items-center justify-center font-mono text-mono-sm text-on-info-container"
                >
                  {retBoardMin}m
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-gutter-md items-center">
            <div className="font-label text-label-md">6. Train departure</div>
            <div className="relative h-9 bg-surface border border-outline rounded">
              {depMs !== null && (
                <div
                  style={{ left: `${pctOfWindow(depMs, windowStartMs)}%` }}
                  className="absolute top-1 bottom-1 -translate-x-1/2 px-2.5 rounded-sm bg-primary text-on-primary font-mono text-mono-sm flex items-center"
                >
                  {formatIstTime(new Date(depMs).toISOString())}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-gutter-lg lg:grid-cols-2">
        <div className="bg-surface-white border border-outline rounded-lg p-gutter-lg">
          <h3 className="font-title text-title-md">Timing calculation</h3>
          <dl className="mt-gutter-sm grid grid-cols-2 gap-y-1.5 text-body-md">
            <dt className="text-on-surface-variant">Original venue arrival</dt>
            <dd className="text-right font-mono text-mono-sm">{origVenueMs ? `${formatIstTime(new Date(origVenueMs).toISOString())} IST` : "—"}</dd>
            <dt className="text-on-surface-variant">Revised station arrival</dt>
            <dd className="text-right font-mono text-mono-sm">
              {stationBounds ? `${formatIstTime(stationBounds[0])}–${formatIstTime(stationBounds[1])} IST` : "On Schedule"}
            </dd>
            <dt className="text-on-surface-variant">Venue arrival (+{inboundTransferMin}m)</dt>
            <dd className="text-right font-mono text-mono-sm">
              {revVenueStartMs !== null && revVenueEndMs !== null
                ? `${formatIstTime(new Date(revVenueStartMs).toISOString())}–${formatIstTime(new Date(revVenueEndMs).toISOString())} IST`
                : "—"}
            </dd>
            <dt className="text-on-surface-variant">Wave 2 dinner service</dt>
            <dd className="text-right font-mono text-mono-sm">
              {formatIstTime(new Date(waveStartMs).toISOString())}–{formatIstTime(new Date(waveEndMs).toISOString())} IST
            </dd>
            <dt className="text-on-surface-variant">Booked return departure</dt>
            <dd className="text-right font-mono text-mono-sm">{depMs ? `${formatIstTime(new Date(depMs).toISOString())} IST` : "—"}</dd>
            <dt className="text-on-surface-variant">Latest venue departure</dt>
            <dd className="text-right font-mono text-mono-sm">{latestExitMs ? `${formatIstTime(new Date(latestExitMs).toISOString())} IST` : "—"}</dd>
            <dt className={`font-semibold ${isConflict ? "text-error" : "text-success"}`}>{isConflict ? "Conflict" : "Spare margin"}</dt>
            <dd className={`text-right font-mono text-mono-sm font-semibold ${isConflict ? "text-error" : "text-success"}`}>
              {isConflict ? `${conflictMins} minutes` : `+${marginMins} minutes`}
            </dd>
          </dl>
        </div>

        <div className="bg-surface-white border border-outline rounded-lg p-gutter-lg flex flex-col justify-between gap-gutter-md">
          <div>
            <h3 className="font-title text-title-md">Operational safeguards</h3>
            <ul className="mt-gutter-sm space-y-2 text-body-md">
              <li className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-success" /> Current plan preserved until explicit publish</li>
              <li className="flex items-center gap-2"><Users className="w-4 h-4 text-success" /> Household remains together ({h1.groupSize} travelers, {wheelchairs} wheelchair)</li>
              <li className="flex items-center gap-2"><Ticket className="w-4 h-4 text-info" /> Travel booking unchanged (Baraat Mode never alters rail tickets)</li>
              <li className="flex items-center gap-2">
                {isConflict ? <AlertCircle className="w-4 h-4 text-error" /> : <ShieldCheck className="w-4 h-4 text-success" />}
                {isConflict ? `${conflictMins}-minute conflict flagged for host review` : "Compatible Wave 2 assignment verified"}
              </li>
            </ul>
          </div>
          <div className="flex justify-end">
            <Button variant="secondary" disabled={busy} onClick={() => runReplay(isConflict ? "late-train-2245" : "late-train-2215")}>
              {busy ? "Applying Replay..." : `Switch to ${isConflict ? "22:45 Compatible Fixture" : "22:15 Conflict Fixture"}`}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
