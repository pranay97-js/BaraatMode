import { Link } from "react-router-dom";
import { ArrowRight, Compass, DoorOpen, Ticket } from "lucide-react";
import courtyardImg from "../assets/brand/entry-courtyard.png";
import { BaraatArchMark } from "../components/brand/BaraatBrand";

export default function EntryPage() {
  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-surface text-on-surface">
      {/* Left 50%: Illustrated Venue & Railway Dusk Scene */}
      <aside className="lg:col-span-6 relative bg-primary-wine overflow-hidden min-h-[300px] lg:min-h-screen flex flex-col justify-between">
        <img
          src={courtyardImg}
          alt="North Indian heritage wedding courtyard at winter dusk with warm amber lantern light through scalloped arches and a distant railway line"
          className="absolute inset-0 w-full h-full object-cover opacity-90"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-primary-wine/90 via-primary-wine/20 to-primary-wine/40 pointer-events-none" />
        <div className="mist-layer absolute inset-x-0 bottom-16 h-32 bg-gradient-to-t from-surface/20 via-surface/10 to-transparent pointer-events-none" />

        <div className="relative z-10 p-gutter-lg lg:p-gutter-xl flex items-center justify-between">
          <div className="inline-flex items-center gap-gutter-sm px-gutter-sm py-gutter-xs rounded-sm bg-primary-wine/85 border border-antique-brass/40 text-on-primary-wine">
            <span className="w-2 h-2 rounded-full bg-marigold" aria-hidden="true" />
            <span className="font-label text-label-md">Synthetic demo environment</span>
          </div>
        </div>

        <div className="relative z-10 p-gutter-lg lg:p-gutter-xl border-t border-antique-brass/30 bg-primary-wine/75">
          <div className="flex flex-wrap items-baseline justify-between gap-gutter-md">
            <div>
              <p className="font-label text-label-sm text-marigold uppercase mb-gutter-xs">Active celebration</p>
              <h2 className="font-headline text-headline-md text-on-primary-wine">Aarav &amp; Meera · Winter Wedding Reception</h2>
            </div>
            <div className="text-left lg:text-right">
              <p className="font-mono text-mono-sm text-on-primary-wine/90 tabular-nums">19 December 2026</p>
              <p className="font-body text-body-md text-on-primary-wine/80">Agra, India · IST</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Right 50%: Entry Portal */}
      <main className="lg:col-span-6 bg-surface flex flex-col justify-between p-gutter-lg sm:p-gutter-xl lg:px-section lg:py-gutter-xl">
        <header className="flex items-center justify-between pb-gutter-lg border-b border-outline">
          <Link to="/" className="inline-flex items-center gap-gutter-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded">
            <BaraatArchMark size={28} />
            <span className="font-headline text-headline-md text-on-surface tracking-tight">Baraat Mode</span>
          </Link>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">Asia/Kolkata · IST</span>
        </header>

        <section className="my-auto py-gutter-xl max-w-xl">
          <p className="font-label text-label-sm text-warning uppercase mb-gutter-sm">The Wedding Station</p>
          <h1 className="font-headline text-display-lg-mobile md:text-display-lg text-on-surface mb-gutter-md">
            Everyone arrives.<br />Everyone celebrates.
          </h1>
          <p className="font-body text-body-lg text-on-surface-variant mb-gutter-xl max-w-prose">
            Coordinate wedding journeys, dinner seating and departures as winter fog shifts plans.
          </p>

          <nav aria-label="Application entry portals" className="flex flex-col gap-gutter-md">
            <Link
              to="/host"
              className="group bg-surface-white border border-outline hover:border-primary rounded-lg p-gutter-lg flex items-center justify-between gap-gutter-md transition-colors duration-hover-transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div className="flex items-start gap-gutter-md">
                <div className="w-11 h-11 rounded bg-primary-container text-primary flex items-center justify-center shrink-0 border border-primary/15">
                  <Compass strokeWidth={1.75} className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <h2 className="font-title text-title-md text-on-surface">Host Command Center</h2>
                    <span className="font-label text-label-sm text-on-surface-variant px-gutter-sm py-0.5 rounded-sm bg-surface-container border border-outline">
                      Staff sign-in
                    </span>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant">Manage arrivals, seating proposals and wedding operations.</p>
                </div>
              </div>
              <ArrowRight strokeWidth={1.75} className="w-5 h-5 text-primary shrink-0 group-hover:translate-x-0.5 transition-transform duration-hover-transition" aria-hidden="true" />
            </Link>

            <Link
              to="/gate"
              className="group bg-surface-white border border-outline hover:border-primary rounded-lg p-gutter-lg flex items-center justify-between gap-gutter-md transition-colors duration-hover-transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div className="flex items-start gap-gutter-md">
                <div className="w-11 h-11 rounded bg-surface-container text-antique-brass flex items-center justify-center shrink-0 border border-outline">
                  <DoorOpen strokeWidth={1.75} className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <h2 className="font-title text-title-md text-on-surface">Gate Check-in</h2>
                    <span className="font-label text-label-sm text-on-surface-variant px-gutter-sm py-0.5 rounded-sm bg-surface-container border border-outline">
                      Usher access
                    </span>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant">Welcome households and register walk-in arrivals.</p>
                </div>
              </div>
              <ArrowRight strokeWidth={1.75} className="w-5 h-5 text-primary shrink-0 group-hover:translate-x-0.5 transition-transform duration-hover-transition" aria-hidden="true" />
            </Link>

            <Link
              to="/g"
              className="group bg-surface-white border border-outline hover:border-primary rounded-lg p-gutter-lg flex items-center justify-between gap-gutter-md transition-colors duration-hover-transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <div className="flex items-start gap-gutter-md">
                <div className="w-11 h-11 rounded bg-surface-container text-primary flex items-center justify-center shrink-0 border border-outline">
                  <Ticket strokeWidth={1.75} className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <h2 className="font-title text-title-md text-on-surface">Guest Invitation</h2>
                    <span className="font-label text-label-sm text-on-surface-variant px-gutter-sm py-0.5 rounded-sm bg-surface-container border border-outline">
                      Private link
                    </span>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant">Open your personal wedding itinerary via #fragment token.</p>
                </div>
              </div>
              <ArrowRight strokeWidth={1.75} className="w-5 h-5 text-primary shrink-0 group-hover:translate-x-0.5 transition-transform duration-hover-transition" aria-hidden="true" />
            </Link>
          </nav>
        </section>

        <footer className="pt-gutter-lg border-t border-outline flex flex-wrap items-center justify-between gap-gutter-sm text-on-surface-variant">
          <span className="font-body text-body-md">
            Staff portals require authorization. <Link to="/auth" className="text-primary hover:underline">Manage local staff session</Link>
          </span>
          <span className="font-mono text-mono-sm">v1.0 · IST</span>
        </footer>
      </main>
    </div>
  );
}
