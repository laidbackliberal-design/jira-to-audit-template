// app.js
import { parseJiraCsv } from "./parse-jira.js";
import { parseTemplate, autoSuggestSheet } from "./parse-template.js";
import { transformFinding, priorityToTemplate, routeFindingToSheets } from "./transforms.js";
import { generateWorkbook, downloadBlob } from "./generate.js";

const status = document.getElementById("status");

const state = {
  findings: [],
  template: null,
  mappings: new Map(),           // component -> sheet ("" means skip)
  priorityDecisions: new Map(),  // issueKey -> "01–Critical" etc. or "__skip__"
};

const announce = (msg) => { status.textContent = msg; };

setupCsvStep();
setupTemplateStep();
setupOutputForm();
announce("Application loaded.");

// ---------- CSV step ----------

function setupCsvStep() {
  const fileInput = document.getElementById("csv-file");
  const result = document.getElementById("csv-result");
  const busy = document.getElementById("csv-busy");

  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    result.hidden = true; result.innerHTML = ""; busy.hidden = false;
    announce(`Parsing ${file.name}.`);
    try {
      state.findings = await parseJiraCsv(file);
      renderCsvResult(result, file, state.findings);
      announce(`${state.findings.length} finding${state.findings.length === 1 ? "" : "s"} loaded from ${file.name}.`);
      renderMappingIfReady();
      renderStep4IfReady();
    } catch (err) {
      renderError(result, "csv-result-heading", "Could not parse the CSV", err);
      announce(`Error parsing ${file.name}: ${err.message}`);
    } finally {
      busy.hidden = true;
    }
  });
}

function renderCsvResult(result, file, findings) {
  const priorities = countBy(findings, (f) => f.priority || "(blank)");
  const components = uniqueComponents(findings);
  const nonAccessibility = findings.filter((f) => f.issueType && f.issueType !== "Accessibility");
  result.innerHTML = `
    <h3 id="csv-result-heading">CSV loaded: ${escapeHtml(file.name)}</h3>
    <dl class="summary">
      <div><dt>Findings</dt><dd>${findings.length}</dd></div>
      <div><dt>Unique components</dt><dd>${components.length}</dd></div>
      <div><dt>Priorities</dt><dd>${formatCounts(priorities)}</dd></div>
    </dl>
    ${nonAccessibility.length > 0
      ? `<div role="alert" class="warning"><strong>Heads up:</strong> ${nonAccessibility.length} of ${findings.length} rows have an Issue Type other than “Accessibility.” They will still be processed.</div>`
      : ""}
    <h4>Preview (first ${Math.min(10, findings.length)} of ${findings.length})</h4>
    ${renderPreviewTable(findings.slice(0, 10))}
  `;
  result.hidden = false;
  result.focus();
}

function renderPreviewTable(rows) {
  if (rows.length === 0) return "<p>No rows to preview.</p>";
  const headRow = ["Issue Key", "Priority", "Summary", "Components", "WCAG SCs"]
    .map((h) => `<th scope="col">${h}</th>`).join("");
  const bodyRows = rows.map((f) => `
    <tr>
      <td>${escapeHtml(f.issueKey || "")}</td>
      <td>${escapeHtml(f.priority || "")}</td>
      <td>${escapeHtml(f.summary || "")}</td>
      <td>${escapeHtml(f.components.join("; "))}</td>
      <td>${escapeHtml(f.wcagSCs.join("; "))}</td>
    </tr>`).join("");
  return `
    <div class="table-wrap" role="region" aria-label="CSV preview" tabindex="0">
      <table>
        <caption class="visually-hidden">Preview of the first ${rows.length} findings.</caption>
        <thead><tr>${headRow}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>`;
}

// ---------- Template step ----------

function setupTemplateStep() {
  const fileInput = document.getElementById("template-file");
  const result = document.getElementById("template-result");
  const busy = document.getElementById("template-busy");

  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    result.hidden = true; result.innerHTML = ""; busy.hidden = false;
    announce(`Inspecting ${file.name}.`);
    try {
      state.template = await parseTemplate(file);
      renderTemplateResult(result, state.template);
      announce(`Template inspected: ${state.template.findingSheets.length} finding sheet${state.template.findingSheets.length === 1 ? "" : "s"} found.`);
      renderMappingIfReady();
      renderStep4IfReady();
    } catch (err) {
      renderError(result, "template-result-heading", "Could not read the template", err);
      announce(`Error reading ${file.name}: ${err.message}`);
    } finally {
      busy.hidden = true;
    }
  });
}

function renderTemplateResult(result, template) {
  const findingNames = template.findingSheets.map((s) => s.name);
  const otherSheets = template.sheets.filter((s) => s.kind !== "finding");
  result.innerHTML = `
    <h3 id="template-result-heading">Template loaded: ${escapeHtml(template.fileName)}</h3>
    <dl class="summary">
      <div><dt>Total sheets</dt><dd>${template.sheets.length}</dd></div>
      <div><dt>Finding sheets</dt><dd>${template.findingSheets.length}</dd></div>
    </dl>
    <h4>Finding sheets detected</h4>
    <ul class="tag-list">
      ${findingNames.map((n) => `<li><code>${escapeHtml(n)}</code></li>`).join("") || "<li><em>None</em></li>"}
    </ul>
    ${otherSheets.length > 0 ? `
      <h4>Other sheets</h4>
      <ul class="tag-list muted">
        ${otherSheets.map((s) => `<li><code>${escapeHtml(s.name)}</code> (${s.kind}${s.hidden ? ", hidden" : ""})</li>`).join("")}
      </ul>` : ""}
  `;
  result.hidden = false;
  result.focus();
}

// ---------- Step 3: mapping ----------

function renderMappingIfReady() {
  if (state.findings.length === 0 || !state.template) return;

  const components = uniqueComponents(state.findings);
  const findingSheets = state.template.findingSheets;
  const sheetSet = new Set(findingSheets.map((s) => s.name));

  for (const c of components) {
    const current = state.mappings.get(c);
    if (current === undefined || (current && !sheetSet.has(current))) {
      state.mappings.set(c, autoSuggestSheet(c, findingSheets));
    }
  }

  const counts = countComponentFindings(state.findings);
  const content = document.getElementById("mapping-content");

  const rows = components.map((c, i) => {
    const selected = state.mappings.get(c) || "";
    const skipSel = selected === "" ? "selected" : "";
    const opts = findingSheets.map((s) => {
      const sel = selected === s.name ? "selected" : "";
      return `<option value="${escapeHtml(s.name)}" ${sel}>${escapeHtml(s.name)}</option>`;
    }).join("");
    return `
      <tr>
        <th scope="row" class="component-name"><code>${escapeHtml(c)}</code></th>
        <td class="numeric">${counts.get(c) || 0}</td>
        <td>
          <label class="visually-hidden" for="mapping-${i}">Target sheet for component ${escapeHtml(c)}</label>
          <select id="mapping-${i}" class="mapping-select" data-component="${escapeHtml(c)}">
            <option value="" ${skipSel}>— Skip —</option>
            ${opts}
          </select>
        </td>
      </tr>`;
  }).join("");

  content.innerHTML = `
    <table class="mapping-table">
      <caption class="visually-hidden">JIRA components mapped to template sheets.</caption>
      <thead><tr><th scope="col">JIRA component</th><th scope="col" class="numeric">Findings</th><th scope="col">Target sheet</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;

  content.querySelectorAll("select.mapping-select").forEach((select) => {
    select.addEventListener("change", (e) => {
      state.mappings.set(e.target.dataset.component, e.target.value);
      updateMappingSummary();
      renderStep4IfReady();
    });
  });

  document.getElementById("step-3").hidden = false;
  updateMappingSummary();
}

function updateMappingSummary() {
  const summary = document.getElementById("mapping-summary");
  if (!summary) return;
  const components = uniqueComponents(state.findings);
  let mapped = 0, skipped = 0;
  for (const c of components) {
    if (state.mappings.get(c)) mapped++; else skipped++;
  }
  summary.textContent = `${mapped} of ${components.length} component${components.length === 1 ? "" : "s"} mapped, ${skipped} skipped.`;
}

// ---------- Step 4: review and download ----------

function renderStep4IfReady() {
  if (state.findings.length === 0 || !state.template) return;

  // Find writable findings (route to at least one sheet).
  const writable = state.findings.filter(
    (f) => routeFindingToSheets(f, state.mappings).length > 0
  );
  const skippedNoMatch = state.findings.length - writable.length;

  // Prune priority decisions for issues no longer ambiguous or no longer present.
  const writableIssues = new Set(writable.map((f) => f.issueKey));
  for (const key of [...state.priorityDecisions.keys()]) {
    if (!writableIssues.has(key)) state.priorityDecisions.delete(key);
  }

  const ambiguous = writable.filter(
    (f) => priorityToTemplate(f.priority).ambiguous
  );

  // Render stats
  const stats = document.getElementById("step-4-stats");
  stats.innerHTML = `
    <div><dt>Findings</dt><dd>${state.findings.length}</dd></div>
    <div><dt>Will be written</dt><dd>${writable.length}</dd></div>
    <div><dt>Skipped (no mapped component)</dt><dd>${skippedNoMatch}</dd></div>
    <div><dt>Need a priority decision</dt><dd>${ambiguous.length}</dd></div>
  `;

  // Render priority review table
  renderPriorityReview(ambiguous);

  // Render overflow warnings
  renderOtherWarnings(writable);

  // Show step
  document.getElementById("step-4").hidden = false;

  // Update preview filename and Generate button enabled state
  updateFilenamePreview();
  updateGenerateEnabled(writable, ambiguous);
}

function renderPriorityReview(ambiguous) {
  const container = document.getElementById("priority-review");
  if (ambiguous.length === 0) {
    container.innerHTML = "";
    return;
  }
  const rows = ambiguous.map((f, i) => {
    const decision = state.priorityDecisions.get(f.issueKey) || "";
    const opt = (val, label) => `<option value="${escapeHtml(val)}" ${decision === val ? "selected" : ""}>${escapeHtml(label)}</option>`;
    return `
      <tr>
        <th scope="row"><code>${escapeHtml(f.issueKey || "")}</code></th>
        <td>${escapeHtml(truncate(f.summary || "", 80))}</td>
        <td>${escapeHtml(f.priority || "(blank)")}</td>
        <td>
          <label class="visually-hidden" for="prio-${i}">Priority decision for ${escapeHtml(f.issueKey)}</label>
          <select id="prio-${i}" class="priority-select" data-issue="${escapeHtml(f.issueKey)}">
            <option value="" ${decision === "" ? "selected" : ""}>— Choose —</option>
            ${opt("01–Critical", "01–Critical")}
            ${opt("02–High", "02–High")}
            ${opt("03–Medium", "03–Medium")}
            ${opt("04–Low", "04–Low")}
            ${opt("05–Recommendation", "05–Recommendation")}
            ${opt("__skip__", "Skip this finding")}
          </select>
        </td>
      </tr>`;
  }).join("");
  container.innerHTML = `
    <h3>Findings needing a priority decision</h3>
    <p>These findings have a priority of <em>None</em>, blank, or unrecognized. Choose one before generating, or skip the finding.</p>
    <div class="table-wrap">
      <table>
        <caption class="visually-hidden">Findings requiring a priority decision.</caption>
        <thead><tr><th scope="col">Issue</th><th scope="col">Summary</th><th scope="col">JIRA priority</th><th scope="col">Decision</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
  container.querySelectorAll("select.priority-select").forEach((select) => {
    select.addEventListener("change", (e) => {
      const key = e.target.dataset.issue;
      const v = e.target.value;
      if (v === "") state.priorityDecisions.delete(key);
      else state.priorityDecisions.set(key, v);
      // Re-evaluate Generate button
      const writable = state.findings.filter((f) => routeFindingToSheets(f, state.mappings).length > 0);
      const ambiguous = writable.filter((f) => priorityToTemplate(f.priority).ambiguous);
      updateGenerateEnabled(writable, ambiguous);
    });
  });
}

function renderOtherWarnings(writable) {
  const container = document.getElementById("other-warnings");
  const items = [];
  for (const f of writable) {
    const t = transformFinding(f);
    const overflow = t.warnings.filter((w) => w.kind !== "priority");
    if (overflow.length > 0) {
      items.push({ issueKey: f.issueKey, warnings: overflow });
    }
  }
  if (items.length === 0) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `
    <details>
      <summary>${items.length} finding${items.length === 1 ? "" : "s"} have data that won’t fit the template (will be truncated)</summary>
      <ul>
        ${items.map((it) => `<li><code>${escapeHtml(it.issueKey)}</code><ul>${it.warnings.map((w) => `<li>${escapeHtml(w.message)}</li>`).join("")}</ul></li>`).join("")}
      </ul>
    </details>
  `;
}

function setupOutputForm() {
  document.getElementById("output-client").addEventListener("input", updateFilenamePreview);
  document.getElementById("output-period").addEventListener("input", updateFilenamePreview);
  document.getElementById("generate-btn").addEventListener("click", onGenerate);
  // Default the period to the current month.
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  document.getElementById("output-period").value = `${yyyy}-${mm}`;
}

function buildFilename() {
  const client = sanitizeFilenamePart(document.getElementById("output-client").value || "CLIENT");
  const period = sanitizeFilenamePart(document.getElementById("output-period").value || "YYYY-MM");
  return `KNW_WCAG-AuditFindings_${client}_${period}.xlsx`;
}

function updateFilenamePreview() {
  const text = document.getElementById("filename-text");
  if (text) text.textContent = buildFilename();
}

function updateGenerateEnabled(writable, ambiguous) {
  const btn = document.getElementById("generate-btn");
  const allDecided = ambiguous.every((f) => state.priorityDecisions.has(f.issueKey));
  const ready = writable.length > 0 && allDecided;
  btn.disabled = !ready;
  btn.setAttribute("aria-disabled", ready ? "false" : "true");
  btn.title = ready
    ? ""
    : (writable.length === 0
        ? "No findings will be written. Adjust component mappings."
        : `Make a decision for ${ambiguous.length - [...state.priorityDecisions.keys()].length} more finding${ambiguous.length - [...state.priorityDecisions.keys()].length === 1 ? "" : "s"}.`);
}

async function onGenerate() {
  const btn = document.getElementById("generate-btn");
  const statusEl = document.getElementById("generate-status");
  if (btn.disabled) return;

  btn.disabled = true;
  statusEl.textContent = "Generating workbook…";
  announce("Generating workbook.");

  try {
    const client = document.getElementById("output-client").value || "CLIENT";
    const period = document.getElementById("output-period").value || "";
    const creator = document.getElementById("output-creator").value || "";
    const result = await generateWorkbook({
      templateBuffer: state.template.buffer,
      findings: state.findings,
      mappings: state.mappings,
      priorityDecisions: state.priorityDecisions,
      metadata: {
        title: `KNW – ${client} Audit WCAG Violations ${period.replace("-", "/")}`,
        creator: creator || "Knowbility",
      },
    });
    const filename = buildFilename();
    downloadBlob(result.blob, filename);
    statusEl.innerHTML = `Generated <code>${escapeHtml(filename)}</code>: ${result.stats.written} finding${result.stats.written === 1 ? "" : "s"} written, ${result.stats.skipped} skipped. Check your Downloads folder.`;
    announce(`Workbook ready. ${result.stats.written} findings written.`);
  } catch (err) {
    statusEl.innerHTML = `<span class="error-text">Error: ${escapeHtml(err.message)}</span>`;
    announce(`Error generating workbook: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
}

// ---------- utilities ----------

function renderError(result, headingId, title, err) {
  result.innerHTML = `<div role="alert" class="error"><h3 id="${headingId}">${escapeHtml(title)}</h3><p>${escapeHtml(err.message)}</p></div>`;
  result.hidden = false;
  result.focus();
}

function uniqueComponents(findings) {
  const set = new Set();
  for (const f of findings) for (const c of f.components) set.add(c);
  return [...set].sort();
}

function countComponentFindings(findings) {
  const m = new Map();
  for (const f of findings) for (const c of f.components) m.set(c, (m.get(c) || 0) + 1);
  return m;
}

function countBy(arr, keyFn) {
  const m = new Map();
  for (const item of arr) {
    const k = keyFn(item);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

function formatCounts(map) {
  return [...map.entries()].sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${escapeHtml(k)}: ${v}`).join(", ");
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function sanitizeFilenamePart(s) {
  return String(s).replace(/[^a-zA-Z0-9_-]/g, "");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}