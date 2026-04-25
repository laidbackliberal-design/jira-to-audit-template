// parse-jira.js
// Pure functions for turning a JIRA CSV export into structured finding objects.
// JIRA exports multi-value fields (Components, WCAG SC, etc.) as repeated columns
// with the same header. We collapse those into arrays here.

import Papa from "https://cdn.jsdelivr.net/npm/papaparse@5.5.3/+esm";

// Map from raw JIRA header -> our structured field name. One value per finding.
const SINGLE_VALUE_FIELDS = {
  "Summary": "summary",
  "Issue key": "issueKey",
  "Issue id": "issueId",
  "Issue Type": "issueType",
  "Status": "status",
  "Priority": "priority",
  "Description": "description",
  "Custom field (Solution)": "solution",
  "Custom field (Current Code)": "currentCode",
  "Custom field (Recommended Code)": "recommendedCode",
  "Custom field (WCAG Version(s))": "wcagVersion",
};

// Headers that may repeat. All values are collected into the named array field.
const MULTI_VALUE_FIELDS = {
  "Components": "components",
  "Custom field (WCAG SC)": "wcagSCs",
  "Custom field (Affected Community)": "affectedCommunities",
  "Attachment": "attachments",
};

export function parseJiraCsv(file) {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: false,         // We handle headers ourselves to support repeated columns
      skipEmptyLines: true,
      complete: (results) => {
        try {
          resolve(structureRows(results.data));
        } catch (err) {
          reject(err);
        }
      },
      error: (err) => reject(err),
    });
  });
}

function structureRows(rows) {
  if (rows.length < 2) {
    throw new Error("CSV is empty or has no data rows.");
  }
  const headers = rows[0];
  const dataRows = rows.slice(1);

  // For each column position, decide ahead of time how to handle it.
  const columnHandlers = headers.map((h) => {
    if (SINGLE_VALUE_FIELDS[h]) return { kind: "single", field: SINGLE_VALUE_FIELDS[h] };
    if (MULTI_VALUE_FIELDS[h]) return { kind: "multi", field: MULTI_VALUE_FIELDS[h] };
    return { kind: "ignore" };
  });

  return dataRows.map((row) => {
    const finding = {};
    // Initialize every multi-value field to [], so consumers don't need null checks.
    for (const field of Object.values(MULTI_VALUE_FIELDS)) finding[field] = [];

    row.forEach((cell, i) => {
      const handler = columnHandlers[i];
      if (!handler || handler.kind === "ignore") return;
      const value = (cell || "").trim();
      if (!value) return;
      if (handler.kind === "single") {
        finding[handler.field] = value;
      } else {
        finding[handler.field].push(value);
      }
    });

    return finding;
  });
}