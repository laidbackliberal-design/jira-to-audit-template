# JIRA to Audit Template

A browser-based tool that converts a JIRA CSV export of accessibility findings into a populated WCAG audit Excel workbook. The Excel template is supplied by the user.

Built to be fully WCAG 2.2 AA compliant — both the app interface and the generated Excel output.

## Status

Under active development.

## Run locally

Open `index.html` in a browser, or use VS Code's Live Server extension.

## Tech

- Vanilla HTML/CSS/JS — no build step
- [PapaParse](https://www.papaparse.com/) for CSV
- [ExcelJS](https://github.com/exceljs/exceljs) for reading/writing .xlsx
