import { describe, expect, it } from "vitest";
import { addWidget, BREAKPOINT_KEYS, COLS, defaultDashboard, parseSaved, removeWidget } from "./layout";

describe("layouts", () => {
  it("fits every widget inside every breakpoint's columns", () => {
    const saved = defaultDashboard();
    for (const bp of BREAKPOINT_KEYS) {
      for (const item of saved.layouts[bp]) {
        expect(item.x + item.w).toBeLessThanOrEqual(COLS[bp]);
      }
    }
  });

  it("puts KPI tiles two per row on phones", () => {
    const xs = defaultDashboard().layouts.xs;
    expect(xs.find((i) => i.i === "revenue")).toMatchObject({ x: 0, w: 1 });
    expect(xs.find((i) => i.i === "orders")).toMatchObject({ x: 1, w: 1 });
  });

  it("adds to the bottom of every breakpoint and removes everywhere", () => {
    const added = addWidget(defaultDashboard(), "top_products");
    for (const bp of BREAKPOINT_KEYS) {
      expect(added.layouts[bp].some((i) => i.i === "top_products")).toBe(true);
    }
    const removed = removeWidget(added, "top_products");
    expect(removed.widgets).not.toContain("top_products");
    for (const bp of BREAKPOINT_KEYS) {
      expect(removed.layouts[bp].some((i) => i.i === "top_products")).toBe(false);
    }
  });

  it("survives old or corrupted saves", () => {
    expect(parseSaved(null)).toBeNull();
    expect(parseSaved({ version: 2 })).toBeNull();
    const parsed = parseSaved({ version: 1, widgets: ["revenue", "not_a_widget"], layouts: {} });
    expect(parsed?.widgets).toEqual(["revenue"]);
    for (const bp of BREAKPOINT_KEYS) expect(parsed?.layouts[bp]).toHaveLength(1);
  });
});
