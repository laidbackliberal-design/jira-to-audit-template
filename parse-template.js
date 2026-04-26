// parse-template.js
const ExcelJS = window.ExcelJS;

const REQUIRED_COLUMNS = ["Issue ID", "Summary", "Priority"];
const SYSTEM_SHEET_NAMES = new Set(["Data Lists", "Summary"]);

export async function parseTemplate(file) {
  if (!ExcelJS) {
    throw new Error("ExcelJS library failed to load. Check your network connection and reload.");
  }
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheets = [];
  workbook.eachSheet((worksheet) => sheets.push(inspectSheet(worksheet)));

  return {
    fileName: file.name,
    sheets,
    findingSheets: sheets.filter((s) => s.kind === "finding"),
    workbook,
  };
}

function inspectSheet(worksheet) {
  const tables = listTables(worksheet);
  const findingTable = tables.find((t) =>
    REQUIRED_COLUMNS.every((c) => t.columns.includes(c))
  );
  const base = {
    name: worksheet.name,
    hidden: worksheet.state === "hidden",
    rowCount: worksheet.rowCount,
  };
  if (SYSTEM_SHEET_NAMES.has(worksheet.name)) {
    return { ...base, kind: "system", tables };
  }
  if (findingTable) {
    return { ...base, kind: "finding", table: findingTable, columns: findingTable.columns };
  }
  return { ...base, kind: "other", tables };
}

function listTables(worksheet) {
  const out = [];
  const tables = worksheet.tables || {};
  for (const name of Object.keys(tables)) {
    const t = tables[name];
    const model = t.table || t.model || t;
    out.push({
      name: model.name || model.displayName || name,
      displayName: model.displayName || model.name || name,
      ref: model.ref,
      columns: (model.columns || []).map((c) => (typeof c === "string" ? c : c.name)),
    });
  }
  return out;
}

// Suggest a sheet for a component name, using a few heuristics.
// Returns the sheet name, or "" if no good match (caller should default to Skip).
export function autoSuggestSheet(componentName, findingSheets) {
  const sheetNames = findingSheets.map((s) => s.name);
  const sheetSet = new Set(sheetNames);

  // 1. Exact match wins (e.g., template renamed to component names).
  if (sheetSet.has(componentName)) return componentName;

  // 2. Case-insensitive exact match.
  const lower = componentName.toLowerCase();
  for (const s of sheetNames) {
    if (s.toLowerCase() === lower) return s;
  }

  // 3. Numeric prefix match: "01 – Home" -> "SCREEN1"; "00 – Global ..." -> "Global".
  const m = componentName.match(/^(\d+)\s*[\u2013\u2014\-]/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n === 0 && sheetSet.has("Global")) return "Global";
    const screenName = `SCREEN${n}`;
    if (sheetSet.has(screenName)) return screenName;
  }

  // 4. No suggestion.
  return "";
}