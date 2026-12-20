import { useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  Armchair,
  BarChart3,
  Bell,
  CalendarClock,
  ClockAlert,
  DoorOpen,
  GitCompare,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  PlayCircle,
  RefreshCw,
  Settings,
  TrainFront,
  Users,
  X
} from "lucide-react";
import { BaraatArchMark, JaaliLattice } from "../brand/BaraatBrand";
import { useHostData } from "../../context/HostDataContext";
import { formatIstTime } from "../../lib/format";
import { Button, StatusBadge } from "../ui/Primitives";
import { cn } from "../../lib/cn";

export function HostShell({ children }: { children: ReactNode }) {
  const { weddingId, setWeddingId, sessionId, setSessionId, dash, connected, proposal, notifications, banner, setBanner, refreshAll, seedOrReset } =
    useHostData();
  const [mobileOpen, setMobileOpen] = useState(false);

  const hhCount = dash?.households?.length ?? 0;
  const pendingCount = proposal ? 1 : 0;
  const notifCount = notifications.length;

  const navGroups = [
    {
      label: "Operations",
      items: [
        { to: "/host", end: true, icon: LayoutDashboard, title: "Overview" },
        { to: "/host/households", icon: Users, title: "Households", badge: hhCount ? String(hhCount) : undefined },
        { to: "/host/travel", icon: TrainFront, title: "Travel Monitor", dot: Boolean(dash?.railStatus && dash.railStatus.status !== "ON_TIME") },
        { to: "/host/hall", icon: Armchair, title: "Hall & Seating" },
        { to: "/host/proposals", icon: GitCompare, title: "Proposals", badge: pendingCount ? String(pendingCount) : undefined },
        { to: "/host/timelines", icon: ClockAlert, title: "Return Timelines" },
        { to: "/gate", icon: DoorOpen, title: "Gate Check-in" }
      ]
    },
    {
      label: "Communication",
      items: [{ to: "/host/notifications", icon: Bell, title: "Notifications", badge: notifCount ? String(notifCount) : undefined }]
    },
    {
      label: "Demo & Sessions",
      items: [
        { to: "/host/replay", icon: PlayCircle, title: "Scenario Replay" },
        { to: "/host/sessions", icon: CalendarClock, title: "Sessions & Catering" },
        { to: "/host/analytics", icon: BarChart3, title: "Analytics" }
      ]
    },
    {
      label: "System",
      items: [
        { to: "/host/settings", icon: Settings, title: "Event Settings" },
        { to: "/host/help", icon: HelpCircle, title: "Help & Shortcuts" }
      ]
    }
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between bg-primary text-on-primary">
      <div>
        <div className="px-gutter-lg py-gutter-lg border-b border-primary-deep flex items-center justify-between">
          <Link to="/" className="flex items-center gap-gutter-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-on-primary rounded">
            <BaraatArchMark className="text-on-primary" accent="#D99424" size={24} />
            <span className="font-headline text-headline-md text-on-primary">Baraat Mode</span>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden p-1.5 rounded text-on-primary/80 hover:bg-primary-deep"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav aria-label="Host navigation" className="px-gutter-sm py-gutter-md flex flex-col gap-gutter-md">
          {navGroups.map((group) => (
            <div key={group.label}>
              <p className="px-gutter-sm mb-gutter-xs font-label text-label-sm text-on-primary/70 uppercase">{group.label}</p>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.end}
                        onClick={() => setMobileOpen(false)}
                        className={({ isActive }) =>
                          cn(
                            "flex items-center justify-between px-gutter-sm py-2 rounded transition-colors duration-hover-transition min-h-[40px]",
                            isActive
                              ? "bg-primary-deep text-on-primary border-l-2 border-marigold font-label text-label-lg"
                              : "text-on-primary/85 hover:bg-primary-deep/60 hover:text-on-primary font-body text-body-md"
                          )
                        }
                      >
                        <span className="flex items-center gap-gutter-sm">
                          <Icon strokeWidth={1.75} className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{item.title}</span>
                        </span>
                        {item.badge && (
                          <span className="font-mono text-mono-sm px-1.5 py-0.5 rounded-sm bg-primary-wine text-marigold tabular-nums">
                            {item.badge}
                          </span>
                        )}
                        {item.dot && <span className="w-2 h-2 rounded-full bg-marigold" aria-label="Delay alert" />}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="mt-auto">
        <JaaliLattice />
        <div className="px-gutter-md py-gutter-md border-t border-primary-deep flex items-center justify-between gap-gutter-sm bg-primary-wine/40">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <div className="w-8 h-8 rounded-full bg-primary-wine text-on-primary-wine border border-antique-brass flex items-center justify-center shrink-0">
              <span className="font-label text-label-md">AS</span>
            </div>
            <div className="min-w-0">
              <p className="font-label text-label-md text-on-primary truncate">Ananya Sharma</p>
              <p className="font-label text-label-sm text-on-primary/70">Wedding Host</p>
            </div>
          </div>
          <Link
            to="/auth"
            aria-label="Staff session"
            className="p-2 rounded text-on-primary/80 hover:text-on-primary hover:bg-primary-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-on-primary"
          >
            <LogOut className="w-4 h-4" />
          </Link>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-surface text-on-surface">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[232px] shrink-0 border-r border-primary-deep">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex bg-primary-wine/50">
          <aside className="w-[260px] h-full shadow-2xl">{sidebarContent}</aside>
          <div className="flex-1" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="min-h-[72px] bg-surface-white border-b border-outline px-gutter-md lg:px-gutter-lg py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded border border-outline bg-surface hover:bg-surface-container"
            >
              <Menu className="w-5 h-5" />
            </button>

            <label className="inline-flex items-center gap-1.5 text-label-sm text-on-surface-variant">
              <span className="sr-only">Wedding</span>
              <select
                aria-label="Wedding fixture"
                value={weddingId}
                onChange={(e) => setWeddingId(e.target.value)}
                className="min-h-[40px] rounded bg-surface-container border border-outline px-gutter-sm font-label text-label-md text-on-surface focus:border-primary focus:ring-primary"
              >
                <option value="demo">Aarav &amp; Meera (demo)</option>
                <option value="demo-2215">Fixture 22:15 (demo-2215)</option>
                <option value="demo-2245">Fixture 22:45 (demo-2245)</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-label-sm text-on-surface-variant">
              <span className="sr-only">Session</span>
              <select
                aria-label="Wedding session"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="min-h-[40px] rounded bg-surface border border-outline px-gutter-sm font-body text-body-md text-on-surface focus:border-primary focus:ring-primary"
              >
                <option value="reception">Reception Dinner</option>
                <option value="brunch_preview">Farewell Brunch (Isolated)</option>
              </select>
            </label>

            <StatusBadge tone="warning">Simulation mode · No external messages sent</StatusBadge>
          </div>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums hidden sm:inline">
              Demo Clock: {formatIstTime(dash?.fixtureClockIso)} IST
            </span>
            <StatusBadge tone={connected ? "success" : "error"}>
              {connected ? "API Connected" : "API Offline"}
            </StatusBadge>
            <Button variant="secondary" onClick={() => refreshAll()} className="min-h-[40px] px-gutter-sm" title="Refresh data">
              <RefreshCw className="w-4 h-4" />
            </Button>
            <Button variant="primary" onClick={() => seedOrReset(false)} className="min-h-[40px]">
              Seed
            </Button>
            <Button variant="secondary" onClick={() => seedOrReset(true)} className="min-h-[40px]">
              Reset
            </Button>
          </div>
        </header>

        {banner && (
          <div
            role="status"
            className={cn(
              "mx-gutter-md lg:mx-gutter-lg mt-gutter-md rounded-lg border px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-md text-body-md",
              banner.kind === "stale" || banner.kind === "error"
                ? "bg-error-container border-error/40 text-on-error-container"
                : banner.kind === "success"
                ? "bg-success-container border-success/40 text-on-success-container"
                : "bg-info-container border-info/30 text-on-info-container"
            )}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} className="text-label-sm underline shrink-0">
              Dismiss
            </button>
          </div>
        )}

        <div className="flex-1 p-gutter-md lg:p-gutter-lg">{children}</div>
      </div>
    </div>
  );
}
