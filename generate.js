// generate.js
// Loads a fresh copy of the template, fills it from findings + user choices,
// and returns a Blob for download.

import { transformFinding, routeFindingToSheets } from "./transforms.js";

const ExcelJS = window.ExcelJS;

// Build a row of cell values matching the template's table column order.
function buildRowValues(transformed, columns) {
  const ac = transformed.affectedCommunities;
  const sc = transformed.scs;
  const valueByName = {
    "Issue ID": transformed.issueId,
    "Summary": transformed.summary,
    "Priority": transformed.priority || "",
    "Description": transformed.description,
    "Affected Community 1": ac[0] || "",
    "Affected Community 2": ac[1] || "",
    "Affected Community 3": ac[2] || "",
    "Affected Community 4": ac[3] || "",
    "Current Code": transformed.currentCode,
    "Solution": transformed.solution,
    "Success Criterion (SC) 1": sc[0]?.name || "",
    "SC 1 WCAG Version": sc[0]?.version || "",
    "SC 1 Level": sc[0]?.level || "",
    "Success Criterion 2": sc[1]?.name || "",
    "SC 2 WCAG Version": sc[1]?.version || "",
    "SC 2 Level": sc[1]?.level || "",
    "Success Criterion 3": sc[2]?.name || "",
    "SC 3 WCAG Version": sc[2]?.version || "",
    "SC 3 Level": sc[2]?.level || "",
  };
  return columns.map((col) => (valueByName[col] !== undefined ? valueByName[col] : ""));
}

function parseRef(ref) {
  // e.g. "A2:S22"
  const m = ref.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
  if (!m) return null;
  return {
    startCol: colLetterToNumber(m[1]),
    startRow: parseInt(m[2], 10),
    endCol: colLetterToNumber(m[3]),
    endRow: parseInt(m[4], 10),
  };
}

function colLetterToNumber(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export async function generateWorkbook({
  templateBuffer,
  findings,
  mappings,
  priorityDecisions = new Map(),
  metadata = {},
}) {
  if (!ExcelJS) throw new Error("ExcelJS library is not loaded.");

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(templateBuffer);

  // Group findings by destination sheet.
  const writesBySheet = new Map();
  let writtenCount = 0;
  let skippedCount = 0;

  for (const finding of findings) {
    const targets = routeFindingToSheets(finding, mappings);
    if (targets.length === 0) { skippedCount++; continue; }

    const decision = priorityDecisions.get(finding.issueKey);
    if (decision === "__skip__") { skippedCount++; continue; }

    let transformed = transformFinding(finding);
    if (decision) {
      transformed = { ...transformed, priority: decision };
    } else if (transformed.priority === null) {
      transformed = { ...transformed, priority: "" };
    }

    for (const sheetName of targets) {
      if (!writesBySheet.has(sheetName)) writesBySheet.set(sheetName, []);
      writesBySheet.get(sheetName).push(transformed);
    }
    writtenCount++;
  }

  // Fill each sheet's Excel Table.
  const sheetCounts = {};
  for (const [sheetName, rows] of writesBySheet) {
    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) continue;

    const tableNames = Object.keys(worksheet.tables || {});
    if (tableNames.length === 0) continue;
    const tableName = tableNames[0];
    const table = worksheet.getTable(tableName);
    const tableModel = table.table || table;
    const columns = (tableModel.columns || []).map((c) => c.name);

    const refRange = parseRef(tableModel.ref || tableModel.tableRef || "");
    if (!refRange) continue;

    const dataStartRow = refRange.startRow + 1; // skip header
    const preAllocatedDataRows = refRange.endRow - refRange.startRow; // count of empty rows below header

    for (let i = 0; i < rows.length; i++) {
      const values = buildRowValues(rows[i], columns);
      if (i < preAllocatedDataRows) {
        // Write directly into pre-allocated rows so we don't leave blanks.
        const rowNumber = dataStartRow + i;
        for (let j = 0; j < values.length; j++) {
          worksheet.getCell(rowNumber, refRange.startCol + j).value = values[j];
        }
      } else {
        // Beyond pre-allocated capacity: extend the table.
        table.addRow(values);
      }
    }
    table.commit();
    sheetCounts[sheetName] = rows.length;
  }

  // Document metadata (helps with accessible Excel output).
  if (metadata.title) workbook.title = metadata.title;
  if (metadata.creator) {
    workbook.creator = metadata.creator;
    workbook.lastModifiedBy = metadata.creator;
  }
  workbook.subject = "WCAG Accessibility Audit Findings";
  workbook.keywords = "accessibility, WCAG, audit, JIRA";
  workbook.modified = new Date();

// ExcelJS quirks fix:
//  1) Tables loaded from an existing workbook don't have a `rows` array,
//     and the save path reads `table.rows.length`. Initialize to [].
//  2) The autoFilter element ExcelJS emits for loaded tables is malformed
//     in a way Excel rejects. Delete it from every property name we know
//     ExcelJS might check, on both possible model shapes. Log the cleaned tables for verification. 
workbook.eachSheet((worksheet) => {
  if (!worksheet.tables) return;
  for (const key of Object.keys(worksheet.tables)) {
    const entry = worksheet.tables[key];
    const targets = [entry, entry.table].filter(Boolean);
    for (const t of targets) {
      if (!t.rows) t.rows = [];
    }
  }
});

  
  const rawBuffer = await workbook.xlsx.writeBuffer();
  const buffer = await stripAutoFilters(rawBuffer);
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  return { blob, stats: { written: writtenCount, skipped: skippedCount, sheetCounts } };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
/**
 * Post-process the saved .xlsx buffer to remove the malformed
 * <autoFilter> elements ExcelJS emits on loaded tables. Excel
 * rejects them and shows a repair dialog otherwise. The .xlsx
 * is a zip of XML files; we surgically edit each table XML.
 */
async function stripAutoFilters(buffer) {
  const JSZip = window.JSZip;
  if (!JSZip) {
    console.warn("[generate] JSZip not available, autoFilter cleanup skipped");
    return buffer;
  }
  const zip = await JSZip.loadAsync(buffer);
  const tablePaths = Object.keys(zip.files).filter((name) =>
    /^xl\/tables\/table\d+\.xml$/.test(name)
  );
  for (const path of tablePaths) {
    const xml = await zip.file(path).async("string");
    const cleaned = xml
      .replace(/<autoFilter\b[^/>]*\/>/g, "")
      .replace(/<autoFilter\b[^>]*>[\s\S]*?<\/autoFilter>/g, "");
    zip.file(path, cleaned);
  }
  return await zip.generateAsync({ type: "arraybuffer" });
}