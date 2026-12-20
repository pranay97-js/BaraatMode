import { useMemo, useState } from "react";
import { Accessibility, Lock, Search, Unlock, ZoomIn, ZoomOut } from "lucide-react";
import { useHostData } from "../context/HostDataContext";
import { Button, StatusBadge } from "../components/ui/Primitives";

const TABLE_COORDS: Record<string, { x: number; y: number }> = {
  T0: { x: 170, y: 245 },
  T1: { x: 325, y: 245 },
  T2: { x: 595, y: 245 },
  T3: { x: 170, y: 465 },
  T4: { x: 325, y: 465 },
  T5: { x: 595, y: 465 }
};

export default function HallFloorplanPage() {
  const { dash, toggleTable } = useHostData();
  const [wave, setWave] = useState<"W1" | "W2">("W1");
  const [viewMode, setViewMode] = useState<"plan" | "list">("plan");
  const [zoom, setZoom] = useState(1);
  const [showRoutes, setShowRoutes] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedTableId, setSelectedTableId] = useState<string>("T0");

  const tables = dash?.tables ?? [];
  const assignments = dash?.assignments ?? [];
  const households = dash?.households ?? [];

  const matchedHouseholdIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(households.filter((h: any) => h.displayLabel.toLowerCase().includes(q) || h.id.toLowerCase().includes(q)).map((h: any) => h.id));
  }, [households, search]);

  const selectedTable = tables.find((t: any) => t.id === selectedTableId) ?? tables[0] ?? null;
  const selectedAssigns = selectedTable
    ? assignments.filter((a: any) => a.table === selectedTable.id && a.wave === wave && a.status === "SEATED")
    : [];

  return (
    <div className="flex flex-col gap-gutter-md max-w-[1400px]">
      <div className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div>
          <p className="font-label text-label-sm text-warning uppercase">The Living Mandap · Agra</p>
          <h1 className="font-headline text-headline-lg text-on-surface">Hall &amp; Seating Floorplan</h1>
        </div>
        <span className="font-body text-body-md text-on-surface-variant">
          {dash?.sessionId ?? "reception"} · {households.length} households · {dash?.counts?.confirmedPlates ?? 0} confirmed guests
        </span>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm bg-surface-white border border-outline rounded-lg p-gutter-sm">
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div role="group" aria-label="Dinner wave" className="inline-flex rounded bg-surface-container p-0.5 border border-outline">
            {(["W1", "W2"] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWave(w)}
                className={`px-gutter-md py-1.5 rounded-sm font-label text-label-md ${
                  wave === w ? "bg-primary text-on-primary" : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                {w === "W1" ? "Wave 1 · 19:55" : "Wave 2 · 21:00"}
              </button>
            ))}
          </div>

          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-on-surface-variant absolute left-3 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Locate household..."
              aria-label="Locate household"
              className="pl-9 pr-3 py-1.5 min-h-[40px] w-56 rounded bg-surface border border-outline-variant text-body-md focus:border-primary focus:ring-primary"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div role="group" aria-label="View mode" className="inline-flex rounded bg-surface-container p-0.5 border border-outline">
            <button
              type="button"
              onClick={() => setViewMode("plan")}
              className={`px-gutter-sm py-1.5 rounded-sm font-label text-label-md ${
                viewMode === "plan" ? "bg-surface-white text-on-surface border border-outline/60" : "text-on-surface-variant"
              }`}
            >
              Floorplan
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`px-gutter-sm py-1.5 rounded-sm font-label text-label-md ${
                viewMode === "list" ? "bg-surface-white text-on-surface border border-outline/60" : "text-on-surface-variant"
              }`}
            >
              List view
            </button>
          </div>

          <div className="inline-flex items-center rounded bg-surface border border-outline divide-x divide-outline">
            <button type="button" onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.1).toFixed(1)))} aria-label="Zoom out" className="px-2.5 py-2 hover:bg-surface-container">
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-2.5 py-1.5 font-mono text-mono-sm tabular-nums">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom((z) => Math.min(1.4, +(z + 0.1).toFixed(1)))} aria-label="Zoom in" className="px-2.5 py-2 hover:bg-surface-container">
              <ZoomIn className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => setZoom(1)} className="px-2.5 py-1.5 hover:bg-surface-container font-label text-label-sm text-on-surface-variant">
              Fit
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowRoutes((r) => !r)}
            aria-pressed={showRoutes}
            className={`min-h-[40px] px-gutter-sm rounded border font-label text-label-md inline-flex items-center gap-1.5 ${
              showRoutes ? "bg-info-container text-on-info-container border-info/30" : "bg-surface border-outline text-on-surface-variant"
            }`}
          >
            <Accessibility className="w-4 h-4" />
            <span>Accessible routes</span>
          </button>
        </div>
      </div>

      {/* Main Split: SVG Canvas + 320px Inspector */}
      <div className="flex flex-col xl:flex-row gap-gutter-md">
        <div className="flex-1 min-w-0">
          {viewMode === "plan" ? (
            <div className="bg-surface border border-outline rounded-lg floorplan-grid overflow-auto min-h-[540px] flex items-center justify-center p-2">
              <svg
                viewBox="0 0 920 640"
                style={{ transform: `scale(${zoom})`, transformOrigin: "center" }}
                className="w-full max-w-[920px] select-none transition-transform duration-floorplan-update ease-floorplan-update"
                role="img"
                aria-label="Interactive Wedding Hall Floorplan"
              >
                <defs>
                  <pattern id="notReadyHatch" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                    <line x1="0" y1="0" x2="0" y2="8" stroke="#655D55" strokeWidth="1.5" strokeOpacity="0.35" />
                  </pattern>
                </defs>

                {/* Courtyard Perimeter */}
                <rect x="24" y="20" width="872" height="600" rx="8" fill="#FDFBF7" fillOpacity="0.72" stroke="#D4C9B8" strokeWidth="2" />
                <rect x="32" y="28" width="856" height="584" rx="4" fill="none" stroke="#E5DDD1" strokeWidth="1" />

                {/* Zones */}
                <rect x="52" y="138" width="350" height="205" rx="6" fill="#FFF4DB" fillOpacity="0.45" stroke="#D99424" strokeWidth="1" strokeDasharray="4 4" />
                <text x="64" y="156" fill="#945B0A" fontFamily="Manrope, sans-serif" fontSize="11" fontWeight="600">HEATED SEATING ZONE</text>

                <rect x="515" y="138" width="270" height="190" rx="6" fill="#EDF4F8" fillOpacity="0.55" stroke="#315E78" strokeWidth="1" strokeDasharray="4 4" />
                <text x="528" y="156" fill="#315E78" fontFamily="Manrope, sans-serif" fontSize="11" fontWeight="600">DRAUGHT / STANDARD ZONE</text>

                <rect x="52" y="370" width="350" height="195" rx="6" fill="#EAF4ED" fillOpacity="0.45" stroke="#246447" strokeWidth="1" strokeDasharray="4 4" />
                <text x="64" y="388" fill="#246447" fontFamily="Manrope, sans-serif" fontSize="11" fontWeight="600">FAST-EXIT &amp; ACCESSIBLE ZONE</text>

                {/* Wedding Stage */}
                <path d="M 270 112 L 270 46 Q 460 22 650 46 L 650 112 Z" fill="#F5EFE5" stroke="#A27A3F" strokeWidth="1.75" />
                <path d="M 310 112 L 310 62 Q 460 40 610 62 L 610 112" fill="none" stroke="#7A1F2B" strokeWidth="1.25" />
                <text x="460" y="76" textAnchor="middle" fill="#1E1B18" fontFamily="Cormorant Garamond, serif" fontSize="20" fontWeight="600">Wedding Stage · Aarav &amp; Meera</text>
                <text x="460" y="96" textAnchor="middle" fill="#655D55" fontFamily="IBM Plex Mono, monospace" fontSize="11">NORTH PAVILION · {wave} VIEW</text>

                {/* Central Aisle & Dining Counter */}
                <rect x="424" y="114" width="72" height="476" fill="#F5EFE5" fillOpacity="0.55" />
                <line x1="460" y1="120" x2="460" y2="584" stroke="#D4C9B8" strokeWidth="1" strokeDasharray="3 5" />
                <text x="460" y="352" textAnchor="middle" fill="#655D55" fontFamily="Manrope, sans-serif" fontSize="10" fontWeight="600" letterSpacing="1.5">CENTRAL AISLE</text>

                <rect x="822" y="150" width="44" height="320" rx="4" fill="#F5EFE5" stroke="#A27A3F" strokeWidth="1.5" />
                <text x="844" y="310" textAnchor="middle" fill="#50141E" fontFamily="Manrope, sans-serif" fontSize="11" fontWeight="600" transform="rotate(-90 844 310)">DINING SERVICE COUNTER</text>

                {/* Entrances */}
                <rect x="380" y="594" width="160" height="24" rx="3" fill="#FFFFFF" stroke="#7A1F2B" strokeWidth="1.75" />
                <text x="460" y="610" textAnchor="middle" fill="#7A1F2B" fontFamily="Manrope, sans-serif" fontSize="11" fontWeight="600">MAIN ENTRANCE</text>

                <rect x="78" y="594" width="176" height="24" rx="3" fill="#EDF4F8" stroke="#315E78" strokeWidth="1.75" />
                <text x="166" y="610" textAnchor="middle" fill="#1F3F52" fontFamily="Manrope, sans-serif" fontSize="11" fontWeight="600">WHEELCHAIR ENTRANCE (RAMP)</text>

                {/* Accessible Routes */}
                {showRoutes && (
                  <g>
                    <path d="M 166 594 L 166 510 L 325 510 L 325 465" fill="none" stroke="#315E78" strokeWidth="2.5" strokeLinecap="round" />
                    <path d="M 166 510 L 170 245" fill="none" stroke="#315E78" strokeWidth="2" strokeOpacity="0.6" strokeLinecap="round" />
                    <circle cx="166" cy="594" r="4" fill="#315E78" />
                  </g>
                )}

                {/* Interactive Tables */}
                {tables.map((t: any, idx: number) => {
                  const pos = TABLE_COORDS[t.id] ?? { x: 170 + (idx % 3) * 190, y: 245 + Math.floor(idx / 3) * 210 };
                  const seated = assignments.filter((a: any) => a.table === t.id && a.wave === wave && a.status === "SEATED");
                  const isMatch = seated.some((a: any) => matchedHouseholdIds.has(a.householdId));
                  const isSelected = selectedTable?.id === t.id;
                  const ready = t.perWaveReadiness?.[wave] !== false;
                  const fill = t.reserve ? "#F5EFE5" : !ready ? "url(#notReadyHatch)" : seated.length ? "#FFFFFF" : "#FDFBF7";
                  const stroke = isSelected ? "#7A1F2B" : isMatch ? "#D99424" : t.zone === "HEATED" ? "#D99424" : "#A27A3F";

                  return (
                    <g
                      key={t.id}
                      onClick={() => setSelectedTableId(t.id)}
                      className="cursor-pointer"
                      role="button"
                      tabIndex={0}
                      aria-label={`Table ${t.id}, ${t.zone}, capacity ${t.capacity}, ${seated.length} clusters seated`}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") setSelectedTableId(t.id);
                      }}
                    >
                      <circle cx={pos.x} cy={pos.y} r={46} fill={fill} stroke={stroke} strokeWidth={isSelected ? 3.5 : 2} />
                      {Array.from({ length: t.capacity }).map((_, sIdx) => {
                        const angle = (sIdx / t.capacity) * Math.PI * 2 - Math.PI / 2;
                        const sx = pos.x + Math.cos(angle) * 56;
                        const sy = pos.y + Math.sin(angle) * 56;
                        const occupied = sIdx < seated.length * 4;
                        const isWcSeat = sIdx < t.accessiblePositions;
                        return (
                          <circle
                            key={sIdx}
                            cx={sx}
                            cy={sy}
                            r={5.5}
                            fill={occupied ? "#7A1F2B" : isWcSeat ? "#315E78" : "#E5DDD1"}
                            stroke="#FFFFFF"
                            strokeWidth="1"
                          />
                        );
                      })}
                      <text x={pos.x} y={pos.y - 6} textAnchor="middle" fill="#1E1B18" fontFamily="IBM Plex Mono, monospace" fontSize="14" fontWeight="600">
                        {t.id}
                      </text>
                      <text x={pos.x} y={pos.y + 10} textAnchor="middle" fill="#655D55" fontFamily="Manrope, sans-serif" fontSize="10" fontWeight="600">
                        {t.reserve ? "RESERVE" : !ready ? "NOT READY" : `${seated.length} grp · ${t.zone}`}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          ) : (
            <div className="rounded-lg border border-outline bg-surface-white divide-y divide-outline">
              {tables.map((t: any) => {
                const seated = assignments.filter((a: any) => a.table === t.id && a.wave === wave && a.status === "SEATED");
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTableId(t.id)}
                    className={`w-full text-left p-gutter-md flex items-center justify-between hover:bg-surface ${
                      selectedTable?.id === t.id ? "bg-primary-container/40" : ""
                    }`}
                  >
                    <div>
                      <span className="font-mono text-mono-md font-semibold">{t.id}</span>
                      <span className="ml-2 text-xs text-on-surface-variant">{t.zone} · Cap {t.capacity} · WC {t.accessiblePositions}</span>
                    </div>
                    <StatusBadge tone={t.reserve ? "warning" : seated.length ? "success" : "neutral"}>
                      {t.reserve ? "RESERVE" : `${seated.length} clusters (${wave})`}
                    </StatusBadge>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right 320px Inspector */}
        <aside className="w-full xl:w-[320px] shrink-0 rounded-lg border border-outline bg-surface-white p-gutter-lg flex flex-col gap-gutter-md">
          {selectedTable ? (
            <>
              <div className="border-b border-outline pb-gutter-sm">
                <p className="font-label text-label-sm text-on-surface-variant uppercase">Table Inspector</p>
                <h2 className="font-headline text-headline-md text-on-surface">
                  {selectedTable.id} · {selectedTable.zone}
                </h2>
                <p className="font-mono text-mono-sm text-on-surface-variant mt-1">
                  Cap {selectedTable.capacity} · Accessible {selectedTable.accessiblePositions} · {wave} Ready:{" "}
                  {selectedTable.perWaveReadiness?.[wave] ? "Yes" : "No"}
                </p>
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <h3 className="font-label text-label-sm text-on-surface-variant uppercase">Seated in {wave}</h3>
                {selectedAssigns.length ? (
                  selectedAssigns.map((a: any) => (
                    <div key={a.clusterId} className="rounded border border-outline bg-surface p-gutter-sm text-xs flex justify-between">
                      <span className="font-semibold">{a.clusterId} ({a.householdId})</span>
                      <StatusBadge tone="success">SEATED</StatusBadge>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-on-surface-variant">No clusters seated here in {wave}.</p>
                )}
              </div>

              <div className="mt-auto pt-gutter-md border-t border-outline flex flex-col gap-gutter-sm">
                <Button variant="secondary" onClick={() => toggleTable(selectedTable, "reserve")}>
                  {selectedTable.reserve ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                  {selectedTable.reserve ? "Release Reserve Pool" : "Lock as Reserve"}
                </Button>
                <Button variant="secondary" onClick={() => toggleTable(selectedTable, "W2", wave)}>
                  Toggle {wave} Readiness
                </Button>
              </div>
            </>
          ) : (
            <p className="text-body-md text-on-surface-variant">Select a table to inspect occupancy and readiness.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
