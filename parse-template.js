// parse-template.js
// Inspect a WCAG audit Excel template (.xltx or .xlsx).
// We look for sheets that contain an Excel Table with the columns we expect,
// and report sheet names so the app can match JIRA components to sheets.

// ExcelJS is loaded via <script> tag in index.html and exposed as a global.
const ExcelJS = window.ExcelJS;

// A sheet qualifies as a "finding sheet" if its table has these columns.
const REQUIRED_COLUMNS = ["Issue ID", "Summary", "Priority"];

// Sheet names we know are not for findings — we leave them alone.
const SYSTEM_SHEET_NAMES = new Set(["Data Lists", "Summary"]);

export async function parseTemplate(file) {
  if (!ExcelJS) {
    throw new Error("ExcelJS library failed to load. Check your network connection and reload.");
  }

  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheets = [];
  workbook.eachSheet((worksheet) => {
    sheets.push(inspectSheet(worksheet));
  });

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
  // ExcelJS stores tables in worksheet.tables as { [name]: Table }.
  // The internal model lives at .table on the Table instance, but we
  // try a few shapes to be robust across versions.
  const out = [];
  const tables = worksheet.tables || {};
  for (const name of Object.keys(tables)) {
    const t = tables[name];
    const model = t.table || t.model || t;
    out.push({
      name: model.name || model.displayName || name,
      displayName: model.displayName || model.name || name,
      ref: model.ref,
      columns: (model.columns || []).map((c) =>
        typeof c === "string" ? c : c.name
      ),
    });
  }
  return out;
}

// Compare a list of unique JIRA component names against finding sheet names.
// Returns matched and unmatched lists for display + later mapping.
export function matchComponentsToSheets(componentNames, findingSheets) {
  const sheetNames = new Set(findingSheets.map((s) => s.name));
  const matched = [];
  const unmatched = [];
  for (const c of componentNames) {
    if (sheetNames.has(c)) matched.push(c);
    else unmatched.push(c);
  }
  // Also: which sheets have no JIRA component pointing at them?
  const componentSet = new Set(componentNames);
  const emptySheets = findingSheets
    .map((s) => s.name)
    .filter((n) => !componentSet.has(n));
  return { matched, unmatched, emptySheets };
}