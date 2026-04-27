// parse-template.js
// Reads an Excel audit-findings template and reports its structure:
// which sheets are "finding" sheets (have an Excel Table with the
// required columns) and which are system sheets (Data Lists, Summary).
// Also returns the raw ArrayBuffer so the workbook can be reloaded
// fresh during the generate step.
 
const ExcelJS = window.ExcelJS;
 
const REQUIRED_COLUMNS = ["Issue ID", "Summary", "Priority"];
const SYSTEM_SHEET_NAMES = new Set(["Data Lists", "Summary"]);
 
/**
 * Parse a user-uploaded .xlsx / .xltx template File.
 * @param {File} file - the File object from <input type="file">
 * @returns {Promise<object>} parsed template info
 */
export async function parseTemplate(file) {
  if (!ExcelJS) {
    throw new Error(
      "ExcelJS library failed to load. Check your network connection and reload the page."
    );
  }
  if (!file) {
    throw new Error("No template file was provided.");
  }
 
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
 
  const sheets = [];
  workbook.eachSheet((worksheet) => {
    sheets.push(inspectSheet(worksheet));
  });
 
  const findingSheets = sheets.filter((s) => s.kind === "finding");
 
  return {
    fileName: file.name,
    buffer,
    sheets,
    findingSheets,
    workbook,
  };
}
 
/**
 * Inspect a single worksheet and classify it.
 */
function inspectSheet(worksheet) {
  const name = worksheet.name;
  const tables = listTables(worksheet);
 
  if (SYSTEM_SHEET_NAMES.has(name)) {
    return {
      name,
      kind: "system",
      tables,
    };
  }
 
  // A "finding" sheet has at least one Excel Table whose columns
  // include the REQUIRED_COLUMNS.
  const findingTable = tables.find((t) =>
    REQUIRED_COLUMNS.every((c) => t.columns.includes(c))
  );
 
  if (findingTable) {
    return {
      name,
      kind: "finding",
      tables,
      tableName: findingTable.name,
      tableRef: findingTable.ref,
      columns: findingTable.columns,
    };
  }
 
  return {
    name,
    kind: "other",
    tables,
  };
}
 
/**
 * Pull all Excel Tables on a worksheet into a simple array.
 * ExcelJS stores them on worksheet.tables as an object keyed by name.
 */
function listTables(worksheet) {
  const tablesObj = worksheet.tables || {};
  const result = [];
  for (const key of Object.keys(tablesObj)) {
    const t = tablesObj[key];
    // ExcelJS table model exposes .table for the underlying definition.
    const def = t.table || t;
    const columns = (def.columns || []).map((c) => c.name);
    result.push({
      name: def.name || key,
      ref: def.tableRef || def.ref || null,
      columns,
    });
  }
  return result;
}
 
/**
 * Suggest which finding sheet a JIRA Component should map to.
 * Heuristics, in order:
 *   1. Exact name match
 *   2. Case-insensitive name match
 *   3. Numeric prefix in component name → SCREEN<N>
 *      e.g. "01 – Home page" → "SCREEN1"
 *   4. "00 – Global..." or component containing "global" → "Global"
 *   5. null (no suggestion)
 *
 * @param {string} componentName
 * @param {Array} findingSheets - array of {name, kind, ...} from parseTemplate
 * @returns {string|null} suggested sheet name or null
 */
export function autoSuggestSheet(componentName, findingSheets) {
  if (!componentName || !findingSheets || findingSheets.length === 0) {
    return null;
  }
  const names = findingSheets.map((s) => s.name);
 
  // 1. Exact match
  if (names.includes(componentName)) {
    return componentName;
  }
 
  // 2. Case-insensitive match
  const lower = componentName.toLowerCase();
  const ci = names.find((n) => n.toLowerCase() === lower);
  if (ci) return ci;
 
  // 3. Numeric prefix → SCREEN<N>
  const numMatch = componentName.match(/^\s*0*(\d+)\b/);
  if (numMatch) {
    const n = parseInt(numMatch[1], 10);
    if (n === 0) {
      // 00 is conventionally Global
      const global = names.find((x) => /global/i.test(x));
      if (global) return global;
    } else {
      const screenName = `SCREEN${n}`;
      if (names.includes(screenName)) return screenName;
      // case-insensitive fallback
      const ciScreen = names.find(
        (x) => x.toLowerCase() === screenName.toLowerCase()
      );
      if (ciScreen) return ciScreen;
    }
  }
 
  // 4. Word "global"
  if (/global/i.test(componentName)) {
    const global = names.find((x) => /global/i.test(x));
    if (global) return global;
  }
 
  return null;
}