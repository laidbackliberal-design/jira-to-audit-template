import { parseJiraCsv } from "./parse-jira.js";
import { parseTemplate, matchComponentsToSheets } from "./parse-template.js";

// app.js

const status = document.getElementById("status");

const state = {
    findings: [],     // populated by Step 1
    template: null,   // populated by Step 2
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
            renderMatchingIfReady();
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
            renderMatchingIfReady();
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

// ---------- Cross-matching ----------

function renderMatchingIfReady() {
    if (state.findings.length === 0 || !state.template) return;

    const result = document.getElementById("template-result");
    const components = uniqueComponents(state.findings);
    const { matched, unmatched, emptySheets } = matchComponentsToSheets(
        components,
        state.template.findingSheets
    );

    const existing = document.getElementById("matching-block");
    if (existing) existing.remove();

    const block = document.createElement("div");
    block.id = "matching-block";
    block.innerHTML = `
        <h4>Component-to-sheet matching</h4>
        ${unmatched.length > 0
            ? `<div role="alert" class="warning">
                    <strong>${unmatched.length} component${unmatched.length === 1 ? "" : "s"}</strong> in your CSV ${unmatched.length === 1 ? "does" : "do"} not match a sheet name in the template. You will be able to map ${unmatched.length === 1 ? "it" : "them"} to a sheet (or skip ${unmatched.length === 1 ? "it" : "them"}) in Step 3.
                 </div>` : `<p>All ${matched.length} component${matched.length === 1 ? "" : "s"} match a finding sheet by name.</p>`}
        ${matched.length > 0 ? `
            <details>
                <summary>${matched.length} matched component${matched.length === 1 ? "" : "s"}</summary>
                <ul class="tag-list">${matched.map((c) => `<li><code>${escapeHtml(c)}</code></li>`).join("")}</ul>
            </details>` : ""}
        ${unmatched.length > 0 ? `
            <details open>
                <summary>${unmatched.length} unmatched component${unmatched.length === 1 ? "" : "s"}</summary>
                <ul class="tag-list">${unmatched.map((c) => `<li><code>${escapeHtml(c)}</code></li>`).join("")}</ul>
            </details>` : ""}
        ${emptySheets.length > 0 ? `
            <details>
                <summary>${emptySheets.length} sheet${emptySheets.length === 1 ? "" : "s"} with no matching component</summary>
                <ul class="tag-list muted">${emptySheets.map((s) => `<li><code>${escapeHtml(s)}</code></li>`).join("")}</ul>
            </details>` : ""}
    `;
    result.appendChild(block);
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
    for (const f of findings) {
        for (const c of f.components) set.add(c);
    }
    return [...set].sort();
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