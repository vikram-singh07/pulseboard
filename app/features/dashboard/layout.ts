/**
 * Grid layouts per screen size. One saved object holds the chosen widgets and
 * a layout for each breakpoint, so phone, tablet and desktop each keep their
 * own arrangement.
 */
import type { WidgetDefinition } from "./widgets";
import { DEFAULT_WIDGETS, WIDGET_MAP } from "./widgets";

export const BREAKPOINTS = { lg: 1100, md: 760, sm: 480, xs: 0 } as const;
export const COLS = { lg: 12, md: 8, sm: 4, xs: 2 } as const;
export type Breakpoint = keyof typeof BREAKPOINTS;
export const BREAKPOINT_KEYS = Object.keys(BREAKPOINTS) as Breakpoint[];

export interface GridItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
}

export type Layouts = Record<Breakpoint, GridItem[]>;

export interface SavedDashboard {
  version: 1;
  widgets: string[];
  layouts: Layouts;
}

/** Scale a widget's desktop size to a breakpoint's column count. */
function sizeFor(def: WidgetDefinition, bp: Breakpoint) {
  const cols = COLS[bp];
  const isKpi = def.size.w <= 3;
  const h = def.size.h;
  const minH = def.size.minH;
  switch (bp) {
    case "xs": // phone, 2 columns: KPIs two per row, everything else full width
      return { w: isKpi ? 1 : 2, h, minW: 1, minH };
    case "sm": // small tablet, 4 columns: KPIs two per row, charts full width
      return { w: isKpi ? 2 : 4, h, minW: isKpi ? 1 : 2, minH };
    case "md": {
      // tablet, 8 columns: KPIs four per row, charts scaled from desktop
      const scale = (n: number) => Math.min(cols, Math.max(2, Math.round((n * cols) / 12)));
      const w = scale(def.size.w);
      return { w, h, minW: Math.min(w, scale(def.size.minW)), minH };
    }
    default:
      return { w: def.size.w, h, minW: def.size.minW, minH };
  }
}

/** Pack widgets left-to-right, top-to-bottom for one breakpoint. */
function packLayout(widgets: string[], bp: Breakpoint): GridItem[] {
  const cols = COLS[bp];
  const items: GridItem[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const type of widgets) {
    const def = WIDGET_MAP.get(type);
    if (!def) continue;
    const size = sizeFor(def, bp);
    if (x + size.w > cols) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    items.push({ i: type, x, y, ...size });
    x += size.w;
    rowHeight = Math.max(rowHeight, size.h);
  }
  return items;
}

export function buildLayouts(widgets: string[]): Layouts {
  return Object.fromEntries(
    BREAKPOINT_KEYS.map((bp) => [bp, packLayout(widgets, bp)]),
  ) as Layouts;
}

export function defaultDashboard(): SavedDashboard {
  return { version: 1, widgets: DEFAULT_WIDGETS, layouts: buildLayouts(DEFAULT_WIDGETS) };
}

export function addWidget(saved: SavedDashboard, type: string): SavedDashboard {
  const def = WIDGET_MAP.get(type);
  if (!def || saved.widgets.includes(type)) return saved;
  const layouts = { ...saved.layouts };
  for (const bp of BREAKPOINT_KEYS) {
    const bottom = (layouts[bp] ?? []).reduce((m, it) => Math.max(m, it.y + it.h), 0);
    layouts[bp] = [...(layouts[bp] ?? []), { i: type, x: 0, y: bottom, ...sizeFor(def, bp) }];
  }
  return { ...saved, widgets: [...saved.widgets, type], layouts };
}

export function removeWidget(saved: SavedDashboard, type: string): SavedDashboard {
  const layouts = { ...saved.layouts };
  for (const bp of BREAKPOINT_KEYS) {
    layouts[bp] = (layouts[bp] ?? []).filter((it) => it.i !== type);
  }
  return { ...saved, widgets: saved.widgets.filter((w) => w !== type), layouts };
}

/**
 * Accept only saved data we understand. Unknown widgets are dropped and
 * missing breakpoints are rebuilt, so old or corrupted saves never break the page.
 */
export function parseSaved(raw: unknown): SavedDashboard | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<SavedDashboard>;
  if (candidate.version !== 1 || !Array.isArray(candidate.widgets)) return null;
  const widgets = candidate.widgets.filter(
    (w): w is string => typeof w === "string" && WIDGET_MAP.has(w),
  );
  const rebuilt = buildLayouts(widgets);
  const layouts = {} as Layouts;
  for (const bp of BREAKPOINT_KEYS) {
    const saved = candidate.layouts?.[bp];
    const valid =
      Array.isArray(saved) &&
      widgets.every((w) => saved.some((it) => it && it.i === w));
    layouts[bp] = valid
      ? saved
          .filter((it) => widgets.includes(it.i))
          .map((it) => {
            const def = WIDGET_MAP.get(it.i)!;
            const size = sizeFor(def, bp);
            return {
              i: it.i,
              x: Number(it.x) || 0,
              y: Number(it.y) || 0,
              w: Number(it.w) || size.w,
              h: Number(it.h) || size.h,
              minW: size.minW,
              minH: size.minH,
            };
          })
      : rebuilt[bp];
  }
  return { version: 1, widgets, layouts };
}
