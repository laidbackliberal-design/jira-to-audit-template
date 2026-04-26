// transforms.js
// Pure functions that turn parsed JIRA findings into rows ready for the audit template.

const PRIORITY_MAP = {
  "Critical": "01–Critical",
  "High": "02–High",
  "Medium": "03–Medium",
  "Low": "04–Low",
  "Recommendation": "05–Recommendation",
};

// Convert a JIRA priority to a template priority.
// Returns { value, ambiguous, reason } where:
//   value:     mapped string, or null if ambiguous/unknown
//   ambiguous: true when the caller must intervene before output
//   reason:    "missing" | "none" | "unknown" (only when ambiguous)
export function priorityToTemplate(jiraPriority) {
  if (!jiraPriority) return { value: null, ambiguous: true, reason: "missing" };
  const mapped = PRIORITY_MAP[jiraPriority];
  if (mapped) return { value: mapped, ambiguous: false };
  if (jiraPriority === "None") return { value: null, ambiguous: true, reason: "none" };
  return { value: null, ambiguous: true, reason: "unknown" };
}

// Parse a WCAG SC string of the form "1.4.3 Contrast (Minimum) (AA)".
// Returns { raw, name, level }.
export function parseWcagSc(sc) {
  const raw = (sc || "").trim();
  if (!raw) return { raw: "", name: "", level: null };
  // The level group is constrained to A|AA|AAA, so the lazy .+? naturally
  // extends past inner parens like "(Minimum)".
  const m = raw.match(/^(.+?)\s*\((A|AA|AAA)\)\s*$/);
  if (m) return { raw, name: m[1].trim(), level: m[2] };
  return { raw, name: raw, level: null };
}

// Transform a parsed finding into the row shape the template expects.
// Up to 3 SCs and up to 4 Affected Communities fit per row; surplus is reported as warnings.
export function transformFinding(finding, options = {}) {
  const priority = priorityToTemplate(finding.priority);

  const scs = (finding.wcagSCs || []).map(parseWcagSc);
  const visibleScs = scs.slice(0, 3);
  const overflowScs = scs.slice(3);

  const communities = finding.affectedCommunities || [];
  const visibleCommunities = communities.slice(0, 4);
  const overflowCommunities = communities.slice(4);

  // The CSV provides a single "WCAG Version(s)" per finding; apply it to every SC.
  const version = finding.wcagVersion || options.templateVersionFallback || "";

  const warnings = [];
  if (priority.ambiguous) {
    warnings.push({
      kind: "priority",
      reason: priority.reason,
      message:
        priority.reason === "none"
          ? `Priority is "None"; pick one in the review step before export.`
          : priority.reason === "unknown"
          ? `Unrecognized priority value "${finding.priority}".`
          : `Priority is missing.`,
    });
  }
  if (overflowScs.length > 0) {
    warnings.push({
      kind: "sc-overflow",
      message: `Template fits 3 Success Criteria; ${overflowScs.length} extra will be dropped: ${overflowScs.map((s) => s.raw).join("; ")}.`,
    });
  }
  if (overflowCommunities.length > 0) {
    warnings.push({
      kind: "community-overflow",
      message: `Template fits 4 Affected Communities; ${overflowCommunities.length} extra will be dropped: ${overflowCommunities.join("; ")}.`,
    });
  }

  return {
    issueId: finding.issueKey || "",
    summary: finding.summary || "",
    priority: priority.value,
    description: finding.description || "",
    affectedCommunities: visibleCommunities,
    currentCode: finding.currentCode || "",
    solution: finding.solution || "",
    scs: visibleScs.map((s) => ({ ...s, version })),
    warnings,
    sourceFinding: finding,
  };
}

// Decide which sheet(s) a finding routes to based on the user's component mappings.
// Returns array of unique sheet names. Empty array => skip this finding entirely.
export function routeFindingToSheets(finding, mappings) {
  const targets = new Set();
  for (const component of finding.components || []) {
    const sheet = mappings.get ? mappings.get(component) : mappings[component];
    if (sheet) targets.add(sheet);
  }
  return [...targets];
}