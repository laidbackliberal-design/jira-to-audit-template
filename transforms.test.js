// transforms.test.js
// Tiny test harness + cases for the transforms module.
import {
  priorityToTemplate,
  parseWcagSc,
  transformFinding,
  routeFindingToSheets,
} from "./transforms.js";

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const eq = (actual, expected, msg) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg || "values differ"}\n  expected: ${e}\n  actual:   ${a}`);
};

// ---- priorityToTemplate ----
test("priorityToTemplate: Critical -> 01–Critical", () => {
  eq(priorityToTemplate("Critical"), { value: "01–Critical", ambiguous: false });
});
test("priorityToTemplate: High -> 02–High", () => {
  eq(priorityToTemplate("High"), { value: "02–High", ambiguous: false });
});
test("priorityToTemplate: Medium -> 03–Medium", () => {
  eq(priorityToTemplate("Medium"), { value: "03–Medium", ambiguous: false });
});
test("priorityToTemplate: Low -> 04–Low", () => {
  eq(priorityToTemplate("Low"), { value: "04–Low", ambiguous: false });
});
test("priorityToTemplate: Recommendation -> 05–Recommendation", () => {
  eq(priorityToTemplate("Recommendation"), { value: "05–Recommendation", ambiguous: false });
});
test("priorityToTemplate: None is ambiguous (reason none)", () => {
  const r = priorityToTemplate("None");
  eq(r.value, null);
  eq(r.ambiguous, true);
  eq(r.reason, "none");
});
test("priorityToTemplate: blank is ambiguous (reason missing)", () => {
  eq(priorityToTemplate(""), { value: null, ambiguous: true, reason: "missing" });
});
test("priorityToTemplate: unknown values are ambiguous (reason unknown)", () => {
  eq(priorityToTemplate("Urgent"), { value: null, ambiguous: true, reason: "unknown" });
});

// ---- parseWcagSc ----
test("parseWcagSc: simple level A", () => {
  eq(parseWcagSc("4.1.2 Name, Role, Value (A)"), {
    raw: "4.1.2 Name, Role, Value (A)",
    name: "4.1.2 Name, Role, Value",
    level: "A",
  });
});
test("parseWcagSc: level AA", () => {
  eq(parseWcagSc("2.4.7 Focus Visible (AA)"), {
    raw: "2.4.7 Focus Visible (AA)",
    name: "2.4.7 Focus Visible",
    level: "AA",
  });
});
test("parseWcagSc: handles inner parens (1.4.3 Contrast (Minimum))", () => {
  eq(parseWcagSc("1.4.3 Contrast (Minimum) (AA)"), {
    raw: "1.4.3 Contrast (Minimum) (AA)",
    name: "1.4.3 Contrast (Minimum)",
    level: "AA",
  });
});
test("parseWcagSc: AAA", () => {
  eq(parseWcagSc("1.4.6 Contrast (Enhanced) (AAA)"), {
    raw: "1.4.6 Contrast (Enhanced) (AAA)",
    name: "1.4.6 Contrast (Enhanced)",
    level: "AAA",
  });
});
test("parseWcagSc: missing level returns null level", () => {
  eq(parseWcagSc("1.1.1 Non-text content"), {
    raw: "1.1.1 Non-text content",
    name: "1.1.1 Non-text content",
    level: null,
  });
});
test("parseWcagSc: trims surrounding whitespace", () => {
  eq(parseWcagSc("  2.4.3 Focus Order (A)  "), {
    raw: "2.4.3 Focus Order (A)",
    name: "2.4.3 Focus Order",
    level: "A",
  });
});
test("parseWcagSc: empty input", () => {
  eq(parseWcagSc(""), { raw: "", name: "", level: null });
});

// ---- transformFinding ----
test("transformFinding: maps a typical finding cleanly", () => {
  const out = transformFinding({
    issueKey: "TEST-1",
    summary: "Test summary",
    priority: "High",
    description: "A description.",
    components: ["01 – Home"],
    affectedCommunities: ["Vision"],
    currentCode: "<a>x</a>",
    solution: "Fix it.",
    wcagSCs: ["1.4.3 Contrast (Minimum) (AA)"],
    wcagVersion: "WCAG 2.1",
  });
  eq(out.issueId, "TEST-1");
  eq(out.priority, "02–High");
  eq(out.affectedCommunities, ["Vision"]);
  eq(out.scs.length, 1);
  eq(out.scs[0].name, "1.4.3 Contrast (Minimum)");
  eq(out.scs[0].level, "AA");
  eq(out.scs[0].version, "WCAG 2.1");
  eq(out.warnings.length, 0);
});
test("transformFinding: warns on >3 SCs and keeps first 3", () => {
  const out = transformFinding({
    priority: "Medium",
    components: [], affectedCommunities: [],
    wcagSCs: [
      "1.1.1 Non-text Content (A)",
      "1.3.1 Info and Relationships (A)",
      "2.4.7 Focus Visible (AA)",
      "4.1.2 Name, Role, Value (A)",
    ],
  });
  eq(out.scs.length, 3);
  if (!out.warnings.find((w) => w.kind === "sc-overflow")) {
    throw new Error("Expected sc-overflow warning");
  }
});
test("transformFinding: warns on >4 communities and keeps first 4", () => {
  const out = transformFinding({
    priority: "Low",
    components: [], wcagSCs: [],
    affectedCommunities: ["Vision", "Hearing", "Motor", "Cognitive", "Speech"],
  });
  eq(out.affectedCommunities.length, 4);
  if (!out.warnings.find((w) => w.kind === "community-overflow")) {
    throw new Error("Expected community-overflow warning");
  }
});
test("transformFinding: surfaces priority warning for None", () => {
  const out = transformFinding({
    priority: "None", components: [], affectedCommunities: [], wcagSCs: [],
  });
  eq(out.priority, null);
  const w = out.warnings.find((x) => x.kind === "priority");
  if (!w || w.reason !== "none") throw new Error("Expected priority/none warning");
});

// ---- routeFindingToSheets ----
test("routeFindingToSheets: maps each component to its sheet", () => {
  const m = new Map([["01 – Home", "SCREEN1"], ["02 – Food Safety", "SCREEN2"]]);
  const out = routeFindingToSheets(
    { components: ["01 – Home", "02 – Food Safety"] }, m
  ).sort();
  eq(out, ["SCREEN1", "SCREEN2"]);
});
test("routeFindingToSheets: dedupes when components share a sheet", () => {
  const m = new Map([["A", "X"], ["B", "X"]]);
  eq(routeFindingToSheets({ components: ["A", "B"] }, m), ["X"]);
});
test("routeFindingToSheets: skipped components are excluded", () => {
  const m = new Map([["A", ""], ["B", "X"]]);
  eq(routeFindingToSheets({ components: ["A", "B"] }, m), ["X"]);
});
test("routeFindingToSheets: returns empty array when nothing maps", () => {
  eq(routeFindingToSheets({ components: ["A", "B"] }, new Map()), []);
});

// ---- Run all ----
export function runAll() {
  const results = tests.map(({ name, fn }) => {
    try {
      fn();
      return { name, passed: true };
    } catch (err) {
      return { name, passed: false, error: err.message };
    }
  });
  const passed = results.filter((r) => r.passed).length;
  return { passed, failed: results.length - passed, total: results.length, results };
}