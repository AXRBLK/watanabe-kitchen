# Watanabe Kitchen quote builder

A static web app for pricing private chef work. Enter headcount, menu, groceries,
hours, rentals and markup; it shows the price per meal, per person, per day, per
week and in total, exports a client-facing PDF, saves quotes to a Google Sheet and
creates invoices there.

## Files

| File | What it is |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | The app. No build step. |
| `calc.js` | All pricing math, in one place. |
| `apps-script/Code.gs` | The Google Sheet backend (quotes, invoices, photo storage). |

## Pricing rules

- One hourly rate covers prep and cooking.
- Service fee = hours x rate x (1 + markup %). Markup is on labor only.
- Groceries, materials and rentals pass through at cost.
- Sales tax is optional (0% by default) and applies only to the lines ticked.
- Per meal / person / day / week figures divide the pre-tax subtotal.
- Costs can be entered for the whole job, per week or per service day, either as
  totals or dish by dish (which also gives a la carte prices).

## Connect the Google Sheet (once, about 5 minutes)

Use the "Watanabe Kitchen — Quotes & Invoices" spreadsheet.

1. Open the sheet, then Extensions > Apps Script.
2. Replace the contents of `Code.gs` with `apps-script/Code.gs` from this folder. Save.
3. Choose the `setup` function in the toolbar and click Run. Approve the permission
   prompt (it asks for this spreadsheet and Drive, for the photo folder).
4. Open the execution log and copy the access key it prints.
5. Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone.
   Deploy, and copy the web app URL (ends in `/exec`).
6. In the quote builder, open Settings, paste the URL and the key, and click
   Test connection.

The URL and key are stored in the browser, not in this repository. Anyone who has
both can write to the sheet, so do not commit them. If the key leaks, run
`resetAccessKey` in the Apps Script editor and paste the new one into Settings.

After changing `Code.gs` later: Deploy > Manage deployments > edit > Version: New
version. The URL stays the same.

## What lands in the sheet

- `Quotes`: one row per quote, updated in place each time it is saved.
- `Invoices`: one row per invoice with a Status column (Unpaid / Paid / Void).
- `INV-0001`, `INV-0002`, ...: one printable tab per invoice.
- Photos go to a private Drive folder named "Watanabe Kitchen quote photos".

## PDF

Export PDF opens the browser print dialog; choose "Save as PDF". Chrome keeps the
olive background automatically. In Safari, tick "Print backgrounds". The "Cream"
paper option is for printing on paper.

## Tests

`node test_calc.js` checks the pricing math against hand-worked numbers.
