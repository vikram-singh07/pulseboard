/**
 * The Overview board: filters, the widget grid and the widget library.
 *
 * Layout persistence is injected (`initialSaved` + `onSave`), so the same
 * component saves to the database inside Shopify admin and to localStorage on
 * the public demo.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigation, useSearchParams } from "react-router";
import {
  Responsive,
  useContainerWidth,
  type Layout as ResponsiveLayout,
} from "react-grid-layout";
import type { DashboardData } from "./metrics";
import type { SourceId } from "./types";
import { ALL_SOURCES, SOURCE_LABELS } from "./types";
import { RANGE_OPTIONS } from "./dates";
import { shortDate } from "./format";
import { WIDGETS, WIDGET_MAP, type WidgetCategory } from "./widgets";
import {
  BREAKPOINTS,
  COLS,
  addWidget,
  defaultDashboard,
  removeWidget,
  type Layouts,
  type SavedDashboard,
} from "./layout";

interface DashboardProps {
  data: DashboardData;
  days: number;
  initialSaved: SavedDashboard | null;
  onSave: (saved: SavedDashboard) => void;
}

const CATEGORIES: Array<WidgetCategory | "All"> = ["All", "Blended", "Store", "Traffic", "Ads"];

export function Dashboard({ data, days, initialSaved, onSave }: DashboardProps) {
  const [saved, setSaved] = useState<SavedDashboard>(initialSaved ?? defaultDashboard());
  const [editing, setEditing] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const libraryRef = useRef<HTMLDialogElement>(null);
  const navigation = useNavigation();
  const { width, containerRef, mounted } = useContainerWidth();

  // Adopt a save that arrives after first render (localStorage on the demo),
  // once only: later loader revalidations must not overwrite live edits.
  const adopted = useRef(Boolean(initialSaved));
  useEffect(() => {
    if (initialSaved && !adopted.current) {
      adopted.current = true;
      setSaved(initialSaved);
    }
  }, [initialSaved]);

  const commit = useCallback(
    (next: SavedDashboard) => {
      setSaved(next);
      onSave(next);
    },
    [onSave],
  );

  const handleLayoutChange = useCallback(
    (_current: unknown, all: Partial<Record<string, ResponsiveLayout>>) => {
      setSaved((prev) => {
        const layouts = { ...prev.layouts } as Layouts;
        for (const [bp, items] of Object.entries(all)) {
          if (!items || !(bp in BREAKPOINTS)) continue;
          layouts[bp as keyof Layouts] = items.map(({ i, x, y, w, h }) => {
            const before = prev.layouts[bp as keyof Layouts]?.find((it) => it.i === i);
            return { i, x, y, w, h, minW: before?.minW, minH: before?.minH };
          });
        }
        const next = { ...prev, layouts };
        if (JSON.stringify(next.layouts) !== JSON.stringify(prev.layouts)) onSave(next);
        return next;
      });
    },
    [onSave],
  );

  const toggleWidget = (type: string) => {
    const title = WIDGET_MAP.get(type)?.title ?? type;
    if (saved.widgets.includes(type)) {
      commit(removeWidget(saved, type));
      setAnnouncement(`${title} removed from Overview`);
    } else {
      commit(addWidget(saved, type));
      setAnnouncement(`${title} added to Overview`);
    }
  };

  const resetLayout = () => {
    commit(defaultDashboard());
    setAnnouncement("Overview reset to the default layout");
  };

  const loading = navigation.state === "loading";

  return (
    <div className="pb-dashboard">
      <header className="pb-toolbar">
        <div className="pb-toolbar__title">
          <h1 className="pb-heading">Overview</h1>
          <SampleBadge data={data} />
        </div>
        <p className="pb-toolbar__range">
          {shortDate(data.range.start)} – {shortDate(data.range.end)} · compared with previous {days} days
        </p>
        <Filters days={days} selected={data.selectedSources} />
        <div className="pb-toolbar__actions">
          <button
            type="button"
            className="pb-button"
            onClick={() => libraryRef.current?.showModal()}
          >
            + Add widget
          </button>
          <button
            type="button"
            className={`pb-button ${editing ? "pb-button--primary" : ""}`}
            aria-pressed={editing}
            onClick={() => setEditing((e) => !e)}
          >
            {editing ? "Done" : "Edit layout"}
          </button>
        </div>
      </header>

      {data.warnings?.map((w) => (
        <p key={w} className="pb-warning" role="note">
          {w}
        </p>
      ))}

      {editing && (
        <p className="pb-hint">
          Drag a widget by its title bar, resize from the bottom-right corner, or remove it with ✕.
          Each screen size (phone, tablet, desktop) keeps its own layout.{" "}
          <button type="button" className="pb-link-button" onClick={resetLayout}>
            Reset to default
          </button>
        </p>
      )}

      <p className="pb-visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      <div
        ref={containerRef as React.RefObject<HTMLDivElement>}
        className={`pb-grid ${editing ? "pb-grid--editing" : ""} ${loading ? "pb-grid--loading" : ""}`}
        aria-busy={loading}
      >
        {saved.widgets.length === 0 && (
          <div className="pb-empty">
            <p>Your Overview is empty.</p>
            <button type="button" className="pb-button pb-button--primary" onClick={() => libraryRef.current?.showModal()}>
              Add your first widget
            </button>
          </div>
        )}
        {mounted && saved.widgets.length > 0 && (
          <Responsive
            width={width}
            breakpoints={BREAKPOINTS}
            cols={COLS}
            layouts={saved.layouts}
            rowHeight={56}
            margin={[12, 12]}
            containerPadding={[0, 0]}
            dragConfig={{ enabled: editing, handle: ".pb-widget__header", cancel: ".pb-widget__remove", enableUserSelectHack: false }}
            resizeConfig={{ enabled: editing, enableUserSelectHack: false }}
            onLayoutChange={handleLayoutChange}
          >
            {saved.widgets.map((type) => {
              const def = WIDGET_MAP.get(type);
              if (!def) return null;
              return (
                <section key={type} className="pb-widget" aria-labelledby={`pb-w-${type}`}>
                  <header className="pb-widget__header">
                    <h2 id={`pb-w-${type}`} className="pb-widget__title">
                      {editing && <span className="pb-widget__grip" aria-hidden="true">⠿</span>}
                      {def.title}
                    </h2>
                    {editing && (
                      <button
                        type="button"
                        className="pb-widget__remove"
                        aria-label={`Remove ${def.title}`}
                        onClick={() => toggleWidget(type)}
                      >
                        ✕
                      </button>
                    )}
                  </header>
                  <div className="pb-widget__body">{def.render(data)}</div>
                </section>
              );
            })}
          </Responsive>
        )}
      </div>

      <WidgetLibrary
        dialogRef={libraryRef}
        selected={saved.widgets}
        selectedSources={data.selectedSources}
        onToggle={toggleWidget}
      />
    </div>
  );
}

/* ---------- Sample / live status ---------- */

function SampleBadge({ data }: { data: DashboardData }) {
  const selected = data.statuses.filter((s) => data.selectedSources.includes(s.id));
  const sample = selected.filter((s) => s.isSample);
  if (sample.length === 0) {
    const latest = selected
      .map((s) => s.lastSyncedAt)
      .filter((d): d is string => Boolean(d))
      .sort()
      .at(0); // the oldest sync is the one that limits freshness
    return latest ? (
      <span className="pb-badge pb-badge--live">
        Live data · synced {new Date(latest).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
      </span>
    ) : null;
  }
  const label =
    sample.length === selected.length
      ? "Sample data"
      : `Sample data: ${sample.map((s) => SOURCE_LABELS[s.id]).join(", ")}`;
  return (
    <span className="pb-badge" title="Generated sample numbers, not real store or ad data. Connect the source to see real numbers.">
      {label}
    </span>
  );
}

/* ---------- Filters: plain links, so they work before JS loads ---------- */

function Filters({ days, selected }: { days: number; selected: SourceId[] }) {
  const [params] = useSearchParams();
  const hrefWith = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) next.set(k, v);
    return `?${next.toString()}`;
  };
  const toggleSource = (s: SourceId) => {
    const next = selected.includes(s) ? selected.filter((x) => x !== s) : [...selected, s];
    // Keep at least one source selected.
    return hrefWith({ sources: (next.length ? next : selected).join(",") });
  };

  return (
    <div className="pb-filters">
      <nav aria-label="Date range" className="pb-segmented">
        {RANGE_OPTIONS.map((d) => (
          <Link
            key={d}
            to={hrefWith({ days: String(d) })}
            className="pb-segmented__item"
            aria-current={d === days ? "true" : undefined}
            preventScrollReset
          >
            {d}d
          </Link>
        ))}
      </nav>
      <nav aria-label="Sources" className="pb-chips">
        {ALL_SOURCES.map((s) => {
          const on = selected.includes(s);
          return (
            <Link
              key={s}
              to={toggleSource(s)}
              className={`pb-chip pb-chip--${s}`}
              aria-pressed={on}
              role="button"
              preventScrollReset
            >
              <span className="pb-chip__dot" aria-hidden="true" />
              {SOURCE_LABELS[s]}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/* ---------- Widget library ---------- */

function WidgetLibrary({
  dialogRef,
  selected,
  selectedSources,
  onToggle,
}: {
  dialogRef: React.RefObject<HTMLDialogElement>;
  selected: string[];
  selectedSources: SourceId[];
  onToggle: (type: string) => void;
}) {
  const [category, setCategory] = useState<WidgetCategory | "All">("All");
  const list = useMemo(
    () => WIDGETS.filter((w) => category === "All" || w.category === category),
    [category],
  );

  return (
    <dialog
      ref={dialogRef}
      className="pb-library"
      aria-labelledby="pb-library-title"
    >
      <div className="pb-library__inner">
        <header className="pb-library__header">
          <h2 id="pb-library-title" className="pb-heading pb-heading--sm">Widget library</h2>
          <form method="dialog">
            <button type="submit" className="pb-button" aria-label="Close widget library">
              Close
            </button>
          </form>
        </header>
        <div className="pb-segmented" role="group" aria-label="Filter by category">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              className="pb-segmented__item"
              aria-pressed={c === category}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
        <ul className="pb-library__list">
          {list.map((w) => {
            const added = selected.includes(w.type);
            const missing = w.sources.filter((s) => !selectedSources.includes(s));
            return (
              <li key={w.type} className="pb-library__item">
                <div>
                  <p className="pb-library__name">{w.title}</p>
                  <p className="pb-library__desc">{w.description}</p>
                  <p className="pb-library__sources">
                    {w.sources.map((s) => SOURCE_LABELS[s]).join(" · ")}
                    {missing.length === w.sources.length && " (no selected source)"}
                  </p>
                </div>
                <button
                  type="button"
                  className={`pb-button ${added ? "" : "pb-button--primary"}`}
                  onClick={() => onToggle(w.type)}
                >
                  {added ? "Remove" : "Add"}
                  <span className="pb-visually-hidden"> {w.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </dialog>
  );
}
