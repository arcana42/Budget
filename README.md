# Budget Dashboard in C

Upload the **contents of site/** to a static webserver. The WebAssembly binary is already compiled, so the server needs no C compiler, CGI, database or Node.js. Keep the assets folder and budget.wasm next to index.html. Use HTTP or HTTPS rather than opening index.html as a local file. If your host requires a MIME mapping, use application/wasm for .wasm. A restrictive Content Security Policy must allow WebAssembly compilation for this application.

## Try it

From this folder, run `python3 -m http.server 8080 --directory site --bind 127.0.0.1` and open http://localhost:8080/ (on Windows, `py -m http.server` also works). Python is only an optional local file server. Import CSV files and PDFs containing embedded text. The included fictional tests/statement.pdf should produce POKE ($15.25) and AMAZON ($10.25), totaling $25.50 with **Bank statements** checked. No files or transactions are sent to the server.

Leave **Bank statements** unchecked for standard credit-card charges. Check it to enable bank parsing when Deposit or Withdraw appears in a transaction header or at the start of a dated transaction (including Deposits and Withdrawals). Mentions in card instructions alone do not select bank mode. Credit or Debit alone does not select bank parsing. A leading Card Ending In column identifies a card statement: the four-digit suffix is skipped before reading the first date, including when the heading wraps. Non-bank imports exclude descriptions containing the standalone word Payment, case-insensitively. Saved reports retain their original entries. Named withdrawal/debit and deposit/credit columns are read separately in CSVs and in positioned PDF tables. Withdrawals count toward spending. Deposits appear as Income with a blank group key, and do not affect merchant totals or spending trends. Statements without recognized table headers use the existing transaction-line rules. With the box unchecked, each file uses only the regular parser. PDF rows require a leading date. When a date has no year, the statement period takes precedence over the current year.

## What runs in C

src/budget.c parses quoted CSV records and extracted PDF transaction lines; recognizes dates and statement periods; normalizes withdrawals; skips credits, balances and deposits from spending totals; derives merchant keys; and aggregates signed integer cents by group and month. The breakdown shows each top merchant’s dated spending divided by the number of distinct months represented in all dated transactions. A dash means there is no dated spending for that merchant. For multiple statements, the summary compares group totals over the last six calendar months of dated data, including missing months as zero. Each Δ column is the change from the previous month. Trend is the arithmetic mean of up to five changes, including zero changes. A single statement shows only Trend ($0.00) between Group and Count. Multiple statements without two distinct dated months show a dash. Count and Total include the full period. Generated group keys skip THE and SP as standalone words. SQ *POKE BROS groups under POKE, and AMAZON MKTPL*W4 under AMAZON. Generated keys skip words containing digits, using the next meaningful word or UNGROUPED if none is available. Saved CSV report keys are authoritative.

site/bridge.js connects the compiled C functions to the browser. PDF.js and its worker decode embedded PDF text locally. HTML, CSS and JavaScript still provide the interface, charts, file chooser and CSV downloads. A PDF without extractable text needs OCR first.

## Rebuild and verify

Use Zig 0.13.0 as a cross-compiler for the **C17** source; no Zig application code is used. From this project's root on Linux/macOS or Windows with WSL:

    ./build.sh
    node tests/check.cjs

If Zig is outside PATH, use `ZIG=/path/to/zig ./build.sh`. Tests use Node.js 20+ and run against the actual site/budget.wasm and bundled PDF reader. Node and Zig are development tools only.

## Files

- src/budget.c — C source for parsing and aggregation.
- build.sh — rebuilds the deployable WebAssembly module.
- site/ — deployable black and sapphire dashboard, including PDF.js and its license.
- tests/ — test runner and fictional PDF fixture.

Review the Transactions tab before relying on totals: matching depends on a statement's layout and filters. Transactions are held only for the current page session.

## CSV export

Export Report downloads transaction rows only. Columns: Date, Source file, Group key, Description, Amount, Raw. Deposits have a negative numeric Amount and retain their original transaction text in Raw.

An unchecked import reports any file errors or unmatched rows without switching on Bank statements or retrying with bank rules. When checked, a file with no spending is retried with the regular parser. If it finds charges, those rows replace the bank result for that file. Explicit bank deposit/withdrawal tables retain their bank classifications, including income-only statements. Exported CSV reports preserve the supplied Group key, including case, spaces and blank keys for income, as well as signed amounts and original source files. TST*SABABA groups as SABABA; Amazon.com*8742F5SW3 groups as Amazon.com.

**Override** works separately for each non-bank PDF. A June/July PDF moves to August; a February/March PDF moves to April, even when analyzed together. Days are kept where possible, or clamped to the last day of the target month. Bank statements, CSVs and imported reports retain their dates. Unchecking Override restores original dates in the dashboard and CSV export.

**Matching amounts** sums spending by PDF and displayed month, then looks for individual transactions of that exact amount in any loaded bank statement, regardless of payment date. Each matching bank row appears once, with its description, amount, date and bank statement filename. Equal purchases in different files do not count as a match, and no transactions are removed.
