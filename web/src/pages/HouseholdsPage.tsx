import { useMemo, useState } from "react";
import { Search, Ticket, Accessibility, Users } from "lucide-react";
import { useHostData } from "../context/HostDataContext";
import { Button, Drawer, StatusBadge } from "../components/ui/Primitives";
import { formatIst } from "../lib/format";

export default function HouseholdsPage() {
  const { dash, lastInvite, createInvite, revokeInvite } = useHostData();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"ALL" | "CONFIRMED" | "WHEELCHAIR" | "DELAYED" | "WALK_IN">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const households = dash?.households ?? [];
  const assignments = dash?.assignments ?? [];

  const filtered = useMemo(() => {
    return households.filter((h: any) => {
      const q = search.trim().toLowerCase();
      if (q && !h.displayLabel.toLowerCase().includes(q) && !h.id.toLowerCase().includes(q)) return false;
      if (filter === "CONFIRMED" && h.confirmationStatus !== "CONFIRMED") return false;
      if (filter === "WHEELCHAIR" && !h.seatingClusters.some((c: any) => c.wheelchairs > 0)) return false;
      if (filter === "WALK_IN" && !h.isWalkIn) return false;
      if (filter === "DELAYED") {
        const bounds = h.itinerary?.etaBounds;
        if (!bounds || !bounds[1] || new Date(bounds[1]).getTime() <= new Date("2026-12-19T19:35:00+05:30").getTime()) return false;
      }
      return true;
    });
  }, [households, search, filter]);

  const selected = households.find((h: any) => h.id === selectedId) ?? null;
  const selectedAssign = selected ? assignments.find((a: any) => a.householdId === selected.id) : null;

  return (
    <div className="flex flex-col gap-gutter-lg max-w-[1280px]">
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <p className="font-label text-label-sm text-warning uppercase">Directory &amp; Invitations</p>
          <h1 className="font-headline text-headline-lg text-on-surface">Households ({households.length})</h1>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="relative">
            <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search family or ID..."
              aria-label="Search households"
              className="min-h-[40px] pl-9 pr-3 rounded bg-surface-white border border-outline-variant text-body-md focus:border-primary focus:ring-primary"
            />
          </div>
          <div role="group" aria-label="Household filter" className="inline-flex rounded bg-surface-container p-0.5 border border-outline">
            {(["ALL", "CONFIRMED", "WHEELCHAIR", "DELAYED", "WALK_IN"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1.5 rounded-sm font-label text-label-sm ${
                  filter === f ? "bg-primary text-on-primary" : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      </div>

      {lastInvite && (
        <div className="rounded-lg border border-success/40 bg-success-container p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="text-body-md text-on-success-container">
            <strong>Invite for {lastInvite.householdId} (copy now — shown once): </strong>
            <code className="font-mono text-mono-sm bg-surface-white px-2 py-1 rounded border border-outline break-all">
              {lastInvite.shareUrl}
            </code>
          </div>
          <Button variant="danger" onClick={() => revokeInvite(lastInvite.inviteId)} className="min-h-[36px] px-3 text-label-sm">
            Revoke
          </Button>
        </div>
      )}

      {/* Desktop Table / Mobile Cards */}
      <div className="rounded-lg border border-outline bg-surface-white overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-outline bg-surface-container/60 font-label text-label-sm text-on-surface-variant uppercase">
              <th className="py-3 px-4">Household</th>
              <th className="py-3 px-4">Party</th>
              <th className="py-3 px-4">Inbound Service</th>
              <th className="py-3 px-4">Return Subgroups</th>
              <th className="py-3 px-4">Published Seat</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline text-body-md">
            {filtered.map((h: any) => {
              const assign = assignments.find((a: any) => a.householdId === h.id);
              const wc = h.seatingClusters.reduce((acc: number, c: any) => acc + (c.wheelchairs ?? 0), 0);
              return (
                <tr key={h.id} className="hover:bg-surface/80">
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => setSelectedId(h.id)}
                      className="text-left font-title text-title-sm text-primary hover:underline"
                    >
                      {h.displayLabel} <span className="font-mono text-mono-sm text-on-surface-variant">({h.id})</span>
                    </button>
                  </td>
                  <td className="py-3 px-4 font-mono text-mono-sm">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-on-surface-variant" /> {h.groupSize}
                    </span>
                    {wc > 0 && (
                      <StatusBadge tone="info" icon={<Accessibility className="w-3 h-3" />} className="ml-2">
                        {wc} WC
                      </StatusBadge>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {h.itinerary ? (
                      <div>
                        <span className="font-mono font-semibold">{h.itinerary.serviceId}</span> ({h.itinerary.origin})
                        <div className="text-on-surface-variant">
                          ETA: {h.itinerary.etaBounds ? `${formatIst(h.itinerary.etaBounds[0])} – ${formatIst(h.itinerary.etaBounds[1])}` : formatIst(h.itinerary.scheduledArrival)}
                        </div>
                      </div>
                    ) : (
                      <StatusBadge tone="neutral">{h.isWalkIn ? "Walk-In" : "Undecided"}</StatusBadge>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-on-surface-variant">
                    {h.departureSubgroups.length} group{h.departureSubgroups.length > 1 ? "s" : ""}
                  </td>
                  <td className="py-3 px-4">
                    {assign?.status === "SEATED" ? (
                      <StatusBadge tone="success">{assign.wave} · {assign.table}</StatusBadge>
                    ) : assign?.status === "UNRESOLVED" ? (
                      <StatusBadge tone="error">Unresolved</StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral">Pending</StatusBadge>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex gap-2">
                      <Button variant="secondary" onClick={() => createInvite(h.id)} className="min-h-[36px] px-2.5 text-label-sm">
                        <Ticket className="w-3.5 h-3.5" />
                        Invite
                      </Button>
                      <Button variant="ghost" onClick={() => setSelectedId(h.id)} className="min-h-[36px] px-2.5 text-label-sm">
                        Details
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-on-surface-variant">
                  No households match your filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected?.displayLabel ?? ""}
        subtitle={selected ? `Household ${selected.id} · ${selected.confirmationStatus} · ${selected.groupSize} travelers` : undefined}
      >
        {selected && (
          <div className="flex flex-col gap-gutter-md text-body-md">
            <div className="rounded-lg border border-outline bg-surface p-gutter-md">
              <h3 className="font-title text-title-sm text-on-surface">Inbound Journey</h3>
              {selected.itinerary ? (
                <dl className="mt-2 grid grid-cols-2 gap-1 text-xs">
                  <dt className="text-on-surface-variant">Service</dt>
                  <dd className="font-mono text-right">{selected.itinerary.serviceId} ({selected.itinerary.origin})</dd>
                  <dt className="text-on-surface-variant">Scheduled Arrival</dt>
                  <dd className="font-mono text-right">{formatIst(selected.itinerary.scheduledArrival)}</dd>
                  <dt className="text-on-surface-variant">Station-to-Venue</dt>
                  <dd className="font-mono text-right">{selected.itinerary.transferMinutes} min</dd>
                </dl>
              ) : (
                <p className="mt-1 text-xs text-on-surface-variant">No inbound rail/travel itinerary entered.</p>
              )}
            </div>

            <div className="rounded-lg border border-outline bg-surface p-gutter-md">
              <h3 className="font-title text-title-sm text-on-surface">Return Subgroups</h3>
              <ul className="mt-2 space-y-1.5 text-xs">
                {selected.departureSubgroups.map((d: any, i: number) => (
                  <li key={i} className="flex justify-between">
                    <span>{d.members.join(", ")}</span>
                    <span className="font-mono">{formatIst(d.departure)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-outline bg-surface p-gutter-md">
              <h3 className="font-title text-title-sm text-on-surface">Seating Clusters &amp; Assignment</h3>
              {selected.seatingClusters.map((c: any) => (
                <p key={c.id} className="mt-1 text-xs font-mono">
                  {c.id}: {c.members.join(", ")} (WC: {c.wheelchairs})
                </p>
              ))}
              <div className="mt-2">
                {selectedAssign?.status === "SEATED" ? (
                  <StatusBadge tone="success">Assigned {selectedAssign.wave} · Table {selectedAssign.table}</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">Not seated in active plan</StatusBadge>
                )}
              </div>
            </div>

            <Button variant="primary" onClick={() => createInvite(selected.id)}>
              <Ticket className="w-4 h-4" />
              Issue Private Household Invite Link
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
}
