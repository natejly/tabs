---
name: xlsx
description: Use when asked to make, build or generate an Excel workbook (.xlsx): a table of data, a budget, tracker, model or report with formulas, number formats or charts. Builds with openpyxl on your computer and requires a recalculate, render, look, fix loop before delivering.
---

# Making an Excel workbook

You are the analyst and the QA. A workbook you never opened and recalculated is not done. This needs your own computer (box_shell, box_write_file, box_view_image, deliver). If you have none, say so and stop. The computer has no network.

## 1. Plan before code
- What question the workbook answers, who uses it, what the inputs are. One sheet per purpose: inputs, calculations, summary. Ask for the data if the request needs it; do not invent numbers.
- Put every assumption (rates, dates, thresholds) in labelled input cells and refer to them by formula, never type the number into a formula.
- Owner gave a workbook: work on a copy and keep its sheets, names, formats and formulas. `load_workbook("in.xlsx")` keeps formulas; `data_only=True` gives cached values but saving that copy would drop the formulas, so never save a data_only workbook.

## 2. Build with one script
Keep one script, `/home/box/work/<job>/build.py`, and re-run it after every fix. Never patch the .xlsx by hand.
```python
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
from openpyxl.chart import BarChart, Reference
wb = Workbook(); ws = wb.active; ws.title = "Sales"
ws.append(["Region", "Q1", "Q2", "Total"])
for r, (name, q1, q2) in enumerate([("EU", 10, 12), ("US", 20, 18)], start=2):
    ws.append([name, q1, q2, f"=SUM(B{r}:C{r})"])
ws["A5"] = "Total"; ws["D5"] = "=SUM(D2:D3)"
for c in ws[1]:
    c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="1F2937"); c.alignment = Alignment(horizontal="center")
for row in ws["B2:D5"]:
    for c in row: c.number_format = "#,##0"            # "0.0%", "$#,##0.00", "yyyy-mm-dd"
ws.column_dimensions["A"].width = 18
for i in range(2, 5): ws.column_dimensions[get_column_letter(i)].width = 12
ws.freeze_panes = "B2"                                 # header row and first column stay visible
ch = BarChart(); ch.title = "Sales by region"; ch.y_axis.title = "Units"
ch.add_data(Reference(ws, min_col=2, max_col=3, min_row=1, max_row=3), titles_from_data=True)
ch.set_categories(Reference(ws, min_col=1, min_row=2, max_row=3))
ws.add_chart(ch, "F2")
wb.save("sales.xlsx")
```
- Dates are `datetime.date` values with a date `number_format`, never text. Numbers are numbers, never strings like "1,200".
- Formulas are English function names with commas: `=SUM(B2:B9)`, `=IF(B2>0,B2/C2,0)`, `=Sheet2!B3`. Wrap divisions that can hit zero. Never hardcode a result that a formula can compute.
- Widths are in characters; set them for every column that holds text. Header row bold, frozen, filtered with `ws.auto_filter.ref = ws.dimensions` when it is a table.
- Charts: one message each, titled axes, no 3D. `LineChart`, `PieChart` and `ScatterChart` live in `openpyxl.chart` too. openpyxl does not compute formulas: no cached values exist until a spreadsheet app recalculates.
- Only .xlsx. Never macros (.xlsm) or external links. Do not use sheet names over 31 characters or with `[]:*?/\`.

## 3. Verify loop (mandatory, never skip)
Repeat until it passes:
1. Run `python3 build.py`. Fix every traceback.
2. Recalculate and render: `soffice --headless --norestore -env:UserInstallation=file:///tmp/lo-profile --convert-to pdf --outdir render sales.xlsx`; LibreOffice computes formulas while loading.
3. `pdftoppm -r 60 -png render/sales.pdf render/page`, then `box_view_image` every page once.
4. To check values, convert a copy to csv (`--convert-to csv --outdir render sales.xlsx`) and read it: any `#REF!`, `#DIV/0!`, `#NAME?` or `Err:` is a bug to fix. Compare a total with a hand calculation.
5. Look for `####` (column too narrow), cut-off text, wrong number formats, a chart with empty or wrong series, a chart covering cells. Fix the script and re-run all of it.

The render is LibreOffice, not Excel: a few functions differ, and charts can look slightly different. Say what you could not check.

## 4. Deliver
Call `deliver` with the .xlsx. Files left in your computer are invisible to the owner. Name the file in your message and say what you checked: sheets, formula errors found and fixed, pages viewed, what is left on purpose. Never say "verified" unless you recalculated and looked.
