// app.js
import { parseJiraCsv } from "./parse-jira.js";

const status = document.getElementById("status");
const fileInput = document.getElementById("csv-file");
const result = document.getElementById("csv-result");
const busy = document.getElementById("csv-busy");

// State that later milestones will use.
let findings = [];

function announce(message) {
  // textContent on a polite live region triggers SR announcement without taking focus.
  status.textContent = message;
}

fileInput.addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;

  result.hidden = true;
  result.innerHTML = "";
  busy.hidden = false;
  announce(`Parsing ${file.name}.`);

  try {
    findings = await parseJiraCsv(file);
    renderResult(file, findings);
    announce(`${findings.length} finding${findings.length === 1 ? "" : "s"} loaded from ${file.name}.`);
  } catch (err) {
    renderError(err);
    announce(`Error parsing ${file.name}: ${err.message}`);
  } finally {
    busy.hidden = true;
  }
});

function renderResult(file, findings) {
  const priorities = countBy(findings, (f) => f.priority || "(blank)");
  const components = new Set(findings.flatMap((f) => f.components));
  const nonAccessibility = findings.filter(
    (f) => f.issueType && f.issueType !== "Accessibility"
  );

  result.innerHTML = `
    <h3 id="csv-result-heading">CSV loaded: ${escapeHtml(file.name)}</h3>
    <dl class="summary">
      <div><dt>Findings</dt><dd>${findings.length}</dd></div>
      <div><dt>Unique components</dt><dd>${components.size}</dd></div>
      <div><dt>Priorities</dt><dd>${formatPriorityCounts(priorities)}</dd></div>
    </dl>
    ${nonAccessibility.length > 0
      ? `<div role="alert" class="warning">
          <strong>Heads up:</strong> ${nonAccessibility.length} of ${findings.length} rows have an Issue Type other than “Accessibility.” They will still be processed.
         </div>`
      : ""}
    <h4>Preview (first ${Math.min(10, findings.length)} of ${findings.length})</h4>
    ${renderPreviewTable(findings.slice(0, 10))}
  `;
  result.hidden = false;
  // Move focus to the result so keyboard/SR users land at the new content.
  result.focus();
}

function renderPreviewTable(rows) {
  if (rows.length === 0) return "<p>No rows to preview.</p>";

  const headers = ["Issue Key", "Priority", "Summary", "Components", "WCAG SCs"];
  const headRow = headers.map((h) => `<th scope="col">${h}</th>`).join("");
  const bodyRows = rows
    .map(
      (f) => `
      <tr>
        <td>${escapeHtml(f.issueKey || "")}</td>
        <td>${escapeHtml(f.priority || "")}</td>
        <td>${escapeHtml(f.summary || "")}</td>
        <td>${escapeHtml(f.components.join("; "))}</td>
        <td>${escapeHtml(f.wcagSCs.join("; "))}</td>
      </tr>`
    )
    .join("");

  return `
    <div class="table-wrap" role="region" aria-label="CSV preview" tabindex="0">
      <table>
        <caption class="visually-hidden">Preview of the first ${rows.length} findings.</caption>
        <thead><tr>${headRow}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
  `;
}

function renderError(err) {
  result.innerHTML = `
    <div role="alert" class="error">
      <h3 id="csv-result-heading">Could not parse the CSV</h3>
      <p>${escapeHtml(err.message)}</p>
      <p>If you exported directly from JIRA, please confirm the file isn't empty and is a valid CSV.</p>
    </div>
  `;
  result.hidden = false;
  result.focus();
}

// ---- utilities ----

function countBy(arr, keyFn) {
  const m = new Map();
  for (const item of arr) {
    const k = keyFn(item);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

function formatPriorityCounts(map) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${escapeHtml(k)}: ${v}`)
    .join(", ");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}
