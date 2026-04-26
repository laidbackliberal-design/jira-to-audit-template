// app.js
import { parseJiraCsv } from "./parse-jira.js";
import { parseTemplate, autoSuggestSheet } from "./parse-template.js";

const status = document.getElementById("status");

const state = {
  findings: [],
  template: null,
  mappings: new Map(),  // component name -> sheet name ("" means Skip)
};

function announce(message) {
  status.textContent = message;
}

setupCsvStep();
setupTemplateStep();
announce("Application loaded.");

// ---------- CSV step ----------

function setupCsvStep() {
  const fileInput = document.getElementById("csv-file");
  const result = document.getElementById("csv-result");
  const busy = document.getElementById("csv-busy");

  fileInput.addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    result.hidden = true;
    result.innerHTML = "";
    busy.hidden = false;
    announce(`Parsing ${file.name}.`);

    try {
      state.findings = await parseJiraCsv(file);
      renderCsvResult(result, file, state.findings);
      announce(`${state.findings.length} finding${state.findings.length === 1 ? "" : "s"} loaded from ${file.name}.`);
      renderMappingIfReady();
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
  const nonAccessibility = findings.filter(
    (f) => f.issueType && f.issueType !== "Accessibility"
  );
  result.innerHTML = `
    <h3 id="csv-result-heading">CSV loaded: ${escapeHtml(file.name)}</h3>
    <dl class="summary">
      <div><dt>Findings</dt><dd>${findings.length}</dd></div>
      <div><dt>Unique components</dt><dd>${components.length}</dd></div>
      <div><dt>Priorities</dt><dd>${formatCounts(priorities)}</dd></div>
    </dl>
    ${nonAccessibility.length > 0
      ? `<div role="alert" class="warning">
          <strong>Heads up:</strong> ${nonAccessibility.length} of ${findings.length} rows have an Issue Type other than “Accessibility.” They will still be processed.
         </div>` : ""}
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

  fileInput.addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    result.hidden = true;
    result.innerHTML = "";
    busy.hidden = false;
    announce(`Inspecting ${file.name}.`);

    try {
      state.template = await parseTemplate(file);
      renderTemplateResult(result, state.template);
      announce(`Template inspected: ${state.template.findingSheets.length} finding sheet${state.template.findingSheets.length === 1 ? "" : "s"} found.`);
      renderMappingIfReady();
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

// ---------- Mapping (Step 3) ----------

function renderMappingIfReady() {
  if (state.findings.length === 0 || !state.template) return;

  const components = uniqueComponents(state.findings);
  const findingSheets = state.template.findingSheets;
  const sheetSet = new Set(findingSheets.map((s) => s.name));

  // 1. Initialize / reconcile mappings.
  // Existing mappings are preserved unless their target sheet no longer exists.
  for (const c of components) {
    if (!state.mappings.has(c)) {
      state.mappings.set(c, autoSuggestSheet(c, findingSheets));
    } else {
      const current = state.mappings.get(c);
      if (current && !sheetSet.has(current)) {
        // Template changed; old target sheet is gone; re-suggest.
        state.mappings.set(c, autoSuggestSheet(c, findingSheets));
      }
    }
  }

  // 2. Build the mapping table.
  const counts = countComponentFindings(state.findings);
  const content = document.getElementById("mapping-content");

  const rows = components.map((c, i) => {
    const selected = state.mappings.get(c) || "";
    const skipSelected = selected === "" ? "selected" : "";
    const options = findingSheets.map((s) => {
      const isSel = selected === s.name ? "selected" : "";
      return `<option value="${escapeHtml(s.name)}" ${isSel}>${escapeHtml(s.name)}</option>`;
    }).join("");
    return `
      <tr>
        <th scope="row" class="component-name"><code>${escapeHtml(c)}</code></th>
        <td class="numeric">${counts.get(c) || 0}</td>
        <td>
          <label class="visually-hidden" for="mapping-${i}">Target sheet for component ${escapeHtml(c)}</label>
          <select id="mapping-${i}" class="mapping-select" data-component="${escapeHtml(c)}">
            <option value="" ${skipSelected}>— Skip —</option>
            ${options}
          </select>
        </td>
      </tr>
    `;
  }).join("");

  content.innerHTML = `
    <table class="mapping-table">
      <caption class="visually-hidden">JIRA components mapped to template sheets.</caption>
      <thead>
        <tr>
          <th scope="col">JIRA component</th>
          <th scope="col" class="numeric">Findings</th>
          <th scope="col">Target sheet</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  // 3. Wire change handlers (delegated would also work).
  content.querySelectorAll("select.mapping-select").forEach((select) => {
    select.addEventListener("change", (e) => {
      const c = e.target.dataset.component;
      state.mappings.set(c, e.target.value);
      updateMappingSummary();
    });
  });

  document.getElementById("step-3").hidden = false;
  updateMappingSummary();
}

function updateMappingSummary() {
  const summary = document.getElementById("mapping-summary");
  if (!summary) return;
  const components = uniqueComponents(state.findings);
  const total = components.length;
  let mapped = 0, skipped = 0;
  for (const c of components) {
    const v = state.mappings.get(c) || "";
    if (v) mapped++; else skipped++;
  }
  summary.textContent = `${mapped} of ${total} component${total === 1 ? "" : "s"} mapped, ${skipped} skipped.`;
}

// ---------- Errors and utilities ----------

function renderError(result, headingId, title, err) {
  result.innerHTML = `
    <div role="alert" class="error">
      <h3 id="${headingId}">${escapeHtml(title)}</h3>
      <p>${escapeHtml(err.message)}</p>
    </div>
  `;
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
  for (const f of findings) {
    for (const c of f.components) m.set(c, (m.get(c) || 0) + 1);
  }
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

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}