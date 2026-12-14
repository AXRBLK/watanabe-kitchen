# Watanabe Kitchen quote builder

A static web app for pricing private chef work. Enter headcount, menu, groceries,
hours, materials & misc. and markup; it shows the price per meal, per person, per day, per
week and in total, exports a client-facing PDF, saves quotes to a Google Sheet and
creates invoices there.

## Files

| File | What it is |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | The app. No build step. |
| `calc.js` | All pricing math, in one place. |
| `apps-script/Code.gs` | The Google Sheet backend (quotes, invoices, photo storage). |

## Pricing rules

- The menu is built day by day. Each cooking day has its dishes and its own prep
  and cooking hours; "repeat for N weeks" multiplies the built days.
- Each dish has a grocery cost for the whole dish. Portion size is a label shown
  on the menu; portion count defaults to one per person and is used only to show
  the cost per portion.
- One hourly rate covers prep and cooking.
- Markup applies to whichever lines she ticks (groceries by default; labor and
  materials & misc. optional). On the client PDF it's folded into the chef
  service line, so the groceries and materials & misc. lines show without markup.
  Groceries read "estimate": at invoice time she bills the estimate or what she
  actually spent, plus the markup if it applies.
- Optional: round the price the quote leads with up, down or to the nearest $5;
  the difference is added to (or taken off) the markup. Per-unit prices round before tax; the total
  rounds the amount due (or the price before tax when tax makes an exact $5
  amount due impossible).
- Sales tax is optional (0% by default) and applies only to the lines ticked.
- Per meal / person / day / week figures divide the pre-tax subtotal.

## Template day and copying forward

- A new menu day starts as a template with one empty dish row for each meal
  ticked under "Meals each day". Ticking or unticking a meal adds or removes
  those empty rows on every day; dishes she has started are never deleted (they
  move to "No meal chosen", and return if the meal is ticked again).
- In days mode, one template day is served on every cooking day. "Copy forward"
  copies the last menu day until there is one per cooking day, so each can be
  changed on its own. Prices don't change when copying forward.

## Menu entry and shopping list

- Dishes are grouped by meal in each day card. Drag a dish by its handle to
  reorder it, or onto another meal (or day) to move it. The PDF uses the same
  order. On phones, use the Meal dropdown instead (touch screens don't drag).
- The shopping list is laid out by menu day, meal and dish, with "+ item"
  buttons in place. "By store" regroups the same items for the shop. Items on a
  menu day count once for every time that day is served.

## Invoice PDFs

"Create invoice" logs the invoice in the sheet (Invoices log + a Google Doc in the invoices folder),
then offers "Download PDF": a clean, printable invoice in the same layout. The
app keeps a snapshot of each invoice it creates, so "INV-0003 PDF" buttons
under the quote summary re-download exactly what was invoiced, even if the
quote changes later.

## Menu days

- "Apply to all days" (days mode, on by default) and "Same cost & portions every
  day" (weeks mode): one template day, named "All Service Days", sets the menu,
  groceries, portions and hours for every service day, so a quote can be built
  from a simple per-day budget. In weeks mode the weekday chips just choose
  which days are served. Switching it off gives each day (or weekday) its own
  copy to change; switching it back on keeps only the first, after asking if the
  others differ.
- "+ Add custom menu day" adds a different day to the rotation; "Copy day from
  past quote" brings one in from a saved quote.

## Chef prep sheet

"Chef prep sheet" (under the quote summary) prints a separate, printer-friendly
PDF for the kitchen, never shown to the client: big numbers for guests, meals a
day, cooking days and meals in all; dietary groups with counts; each menu day's
dishes with portion size, portion count, who it's safe for and grocery cost,
plus prep and cooking hours; and the shopping list as tick boxes (items already
ticked in the app print crossed off; with no list, blank lines to write on).

## Shopping and spending

- The shopping list has Write and Check off modes. Check off shows each line
  with a tick box for use while shopping; ticks are saved with the quote.
- To record spending on an earlier job: Saved quotes → "Record spending" next to
  the job. It opens with a spending line ready; enter the amount (and what it
  covers), then click "Save to Google Sheet".
- "You keep" includes the grocery difference once spending is recorded (assuming
  groceries are invoiced at the estimate), with a per-hour breakdown: labor,
  markup, rounding and grocery savings or overspend.

## Shared settings (Settings tab)

Business details, defaults and images are kept in the sheet's **Settings** tab
(Key | Setting | Value | Notes), so they can be managed in one place:

- Edit the **Value** column in the sheet; every device picks it up the next
  time the app opens (or when Settings is opened).
- Changes made in the app's Settings write back to the tab when Done is
  clicked. Labels and notes you write in the tab are left alone.
- Settings: business name, tagline, email, Instagram, default hourly rate,
  markup and sales tax, meal choices and dietary categories (comma-separated),
  simple menu note, the note on every quote, payment instructions, top bar
  animation, and the logo, default cover and footer images (as Drive file ids;
  clear one to remove that image everywhere).
- The first time the app connects to a sheet without a Settings tab, it creates
  one and fills it in from that browser's settings.
- Only the web app URL and access key stay in each browser.

## Images

- Quote photos are kept in the browser until the quote is saved to the sheet,
  then uploaded to the "Photos" (inside "Watanabe Kitchen / Xerophyte") folder in the Google
  Drive of the account that deployed the Apps Script.
- The logo and default cover and footer images are set in Settings, saved to the
  same Drive folder, and listed in the Settings tab by file id.

## Clients

- Client name, email and address are entered under "who & what". The address
  prints in the invoice's Bill to block.

## Dates

- Start and end dates are a topline range for setting expectations; they don't
  change any counts or prices. The end date only appears when the job has more
  than one cooking day.
- The end date fills in automatically from the start date and the repeat
  (consecutive days, or the chosen weekdays for N weeks). Typing a different end
  date overrides it; clearing it goes back to automatic.
- Gentle notes appear when the dates and the repeat disagree: too few or too
  many days in the range, or a start/end that isn't a serving weekday.
- The range prints at the top of the quote PDF and the invoice doc.
- Every quote ends with a note (editable in Settings) that a change to the
  arrangement means the price and terms will be renegotiated.

## Schedule

- "Repeat the menu for X days": the job has X cooking days. The menu days she
  builds rotate through them in order (Day 1, Day 2, Day 1, ...), and each is
  priced every time it is served. If she builds more menu days than the job has
  cooking days, the extras are flagged and not priced.
- "Repeat the menu for N weeks": she picks the weekdays she serves on. Each
  weekday gets its own menu day, named for the weekday, repeated each week.

## Groceries (optional, folded away)

- A plain shopping list (one item per line) and a record of what was actually
  spent: for the whole job, a week or a menu day, each compared with the
  estimate for what it covers.
- When creating an invoice with actual spend entered, she chooses whether to
  bill groceries at the estimate or at what was spent. When the markup applies
  to groceries, each choice shows the markup it adds (it goes in the chef
  service line).
- Photos: under each photo, "What's cooking?" suggests this menu's dishes and
  dishes from saved quotes, or she can type anything. It captions the photo.
- Menu days: with more than one day, one table shows at a time; pick the day
  from the tabs beside the "Apply to all days" switch.
- Dishes reused from a past quote note how that job's groceries ran.

## Menu style

- **Detailed:** dishes per day, each with meal, portions and grocery cost.
- **Simple:** per cooking day, one grocery amount, an optional note
  ("root vegetables, miso soups"), portions per meal (blank = one per person) and
  safe portions per dietary group (blank = the group's size). Coverage checks
  those numbers against the headcount and dietary groups. The PDF shows an
  editable seasonal note, the meals served each day, and each day's note.
- Each style keeps its own entries, so switching back and forth loses nothing.
  Prep and cooking hours are shared.

## Coverage and dietary needs

- The meals a job includes (Breakfast, Lunch, Dinner, Snack, or her own) are
  ticked under "when & how many". That list is the Meal dropdown on every dish, and its
  length is "meals per person per day".
- Dietary groups are named subsets of the headcount (presets: gluten-free,
  dairy-free, vegetarian, vegan, anti-inflammatory, postpartum; or any name).
  Each person is in at most one group. Each dish is marked with the groups it
  is safe for; those labels print on the PDF.
- A day is covered when every ticked meal has a dish and, at every meal, each
  person can get a portion of something they can eat. Each day card shows the
  portions on the menu against the people to feed, meal by meal. People
  in a group are fed only from dishes marked safe for it.
- Coverage is a warning only. It never changes a price or blocks an export.

## Reusing past work

Once the sheet is connected, dishes and days from saved quotes can be reused:

- Typing a dish name suggests past dishes. Picking one fills its description,
  portion size and grocery cost. Cost is carried per portion and multiplied by
  this quote's portions; the most recent version of a dish wins.
- "Add a day from a past quote" brings in a whole day: dishes scaled the same
  way, hours unchanged.
- In Saved quotes, "Copy as new" starts a new quote from an old one for the same
  client, with its own number, dates, invoices and spending.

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

## The sheet is the record

- A quote's number and its invoices are read from the sheet, not remembered by
  the browser. The app re-checks when it opens and whenever you come back to
  its tab.
- An invoice counts while its row is in the Invoices log and its Status isn't
  "Void" (older tab invoices also need their INV tab). To cancel one, set
  Status to Void.
- If a quote's row is deleted from the Quotes tab, the app treats the quote as
  unsaved; saving again gives it a new number.

## What lands in the sheet

- `Quotes`: one row per quote, updated in place each time it is saved.
- `Invoices`: one row per invoice with a Status column (Unpaid / Paid / Void).
- `INV-0001`, `INV-0002`, ...: one printable tab per invoice, laid out like a
  classic invoice (issued-to and invoice details, description / rate / qty /
  total, subtotal, tax, total, payment info). The chef service line shows an
  hourly rate that already includes any markup. If "Show the client the
  breakdown" is off for the quote, the invoice has one chef service line for
  the whole amount before tax. To send one as a PDF: open the
  tab, File → Download → PDF, and choose "Current sheet" and "Fit to width".
- Photos go to a private Drive folder named "Photos" (inside "Watanabe Kitchen / Xerophyte").

## PDF

Export PDF opens the browser print dialog; choose "Save as PDF". Chrome keeps the
olive background automatically. In Safari, tick "Print backgrounds". The "Cream"
paper option is for printing on paper.

## Updating the app

`index.html` loads `styles.css`, `calc.js` and `app.js` with a `?v=` version.
Change it with every update so browsers fetch the new files instead of a
cached copy (GitHub Pages lets browsers cache files for about 10 minutes).

## Tests

`node test_calc.js` checks the pricing math against hand-worked numbers.

## Saving and invoicing safeguards

- The Save button sits in the lower right. It turns yellow when the quote has
  changes the Google Sheet doesn't have, and shows "Saved as Q-####" when it's
  up to date. Closing the tab, starting a new quote or opening another one with
  unsaved changes asks first.
- Create invoice first asks the sheet which invoices the quote already has (Void
  ones don't count). If there are any, it lists them and she has to tick "Yes,
  create another invoice". It checks once more right before creating.
- Editing a quote in the sheet: the Quote date, Client, Client email and Title
  cells can be edited there, and the app picks the edits up next time the quote
  is opened. Everything else (menu, prices) comes from the "Data (do not edit)"
  column, which the app rewrites on every save, so change those in the app.
- Business address (Settings) prints on invoices under the business name.
- Standard portion sizes are set in Settings (comma-separated, shared through
  the sheet). Every Portion size field offers them as she types: "8" or "bowl"
  narrows the list, and she can still type any size of her own.
- Light or dark: the Light / Dark button in the top bar switches the app
  between cream and olive. It starts in cream (light); her choice is remembered per browser and doesn't change the
  quote PDF, which keeps its own theme per quote.

## Spending in the sheet

- Quotes tab: "Groceries spent" (total of what she entered) and "Spent vs estimate"
  (spent minus the estimate for what those entries cover; negative means under).
- Spending tab: one row per entry, with what it covers, the estimate for that part,
  the difference and her note. Quote # links to the quote's row. The rows for a quote
  are replaced each time it's saved. Older sheets get the new columns added
  automatically, just before the hidden data column.

## Saved quotes and reports

- Saved quotes are listed newest quote date first. Paid quotes (every invoice marked
  Paid in the Invoices log) and closed quotes are hidden; "Show paid & closed" brings
  them back. The totals underneath: Quoted (open quotes with no invoice yet), Unpaid
  (invoices not marked Paid) and Paid.
- Close a saved quote with the Closed switch in the quote panel, under Create invoice.
  It asks for an optional reason. The Quotes tab gets Closed and Close reason columns.
- Reports (link in the top bar, after Saved quotes) reads every saved quote from the sheet. Jobs are
  grouped by service start date (quote date if there's no start). It shows Quoted /
  Unpaid / Paid, take-home (labor + markup; with actuals it also counts grocery
  savings or overruns), hours and pay per hour, money by month, where the money goes,
  per-hour by job against her rate, an Upcoming calendar (next 30 / 60 / 90 days: each job on the days it's served, coloured Paid / Invoiced, unpaid / Quoted; click one to open it), groceries estimate vs spent, and a jobs table.
  Closed quotes are left out of the money and listed underneath.
- Invoices in the quote panel: each invoice shows Paid or Unpaid. "Mark paid" asks for
  the amount received (defaults to the invoice total) and the date; it updates the
  Invoices log (Status, Paid on, Amount paid) and adds Paid and Balance due lines under
  the total on the invoice doc and the invoice PDF. "Mark unpaid" undoes it. Less than the total received marks it
  Partly paid: the part received counts as Paid, the rest stays Unpaid, and "Update
  payment" records more. More than the total counts as a tip (Tip column in the Invoices log,
  "Includes tip" on the invoice, a Tips box in Reports). Paid totals and Reports use the
  amount received.
- Each "What you actually spent" entry has a category: Groceries (trued up against the
  grocery budget; pick the whole job, a week or a menu day) or a materials & misc. line
  ("Materials: Ice") or "Other materials & misc.". Those are compared with what the line was quoted at, kept
  apart from groceries, and count in You keep and Reports.
- Past client: the "Past client…" menu beside Client name lists clients from saved
  quotes (newest details for each); picking one fills in name, email, phone and address.
- Containers (in materials & misc.): "Client's own" or "I bring them". When she brings
  them, a per-meal charge (default from Settings, "Container charge per meal") adds a
  "Glass containers (N meals × $X)" line. Either choice is stated under "the details"
  on the quote.
- The note printed on every quote can include a list: lines starting with • print as
  bullets.
- Quick quote (receipt): a button under the quote. Prints a short receipt-sized page
  (4.25 in wide) with P-Chan, the client, dates, people and meals, and the cost lines.
  It follows the full PDF's choices: breakdown on or off, the price shown on the quote,
  and price per meal.
- Deposit: set under "on the pdf" (50% by default; Settings has the starting
  value; 0 for none). The full PDF shows the deposit and the balance before service
  under the total; the quick quote shows the deposit line.
- The quick quote also prints the note from Settings (and the quote's "Terms or important reminders" (under a "Terms & reminders" label) note)
  before the sign-off.
- Job type (top of the quote): One-off or Recurring. It's set from the schedule (more
  than one cooking day = recurring) until she picks one. It chooses which note prints
  in "the details": "Note for recurring plans" (Settings) or, for a one-off, the
  "What this job includes" text written on that quote, followed by the quote's "Terms or important reminders" (under a "Terms & reminders" label) and the note printed on every quote.

## Home screen

- The app opens with pill buttons under the header (the "Whatcha’ cookin?" greeting is off for now):
  New quote, Saved quotes, and Continue (the quote she was last working on).
- Saved quotes opens right there under its button (no pop-up); opening a quote from it
  goes to Build.
- Build | Preview only show while working on a quote. Reports and Settings stay top right.
- Job type and "What this job includes" sit under the deposit in "on the pdf". Recurring
  quotes start with the standard note from Settings; typing in the box changes it for
  that quote only ("Use the standard note" puts it back).

## Keeping it quick

- Only the settings check runs as the page opens. Past dishes, days and clients (the
  library) show from this browser's copy straight away and refresh from the sheet once
  the page is idle; the sheet sends a trimmed copy of each quote for it.
- Quote photos download from Drive only once a quote is open (not on the home screen).
- The receipt logo is small (about 15 KB) and fetched in the background before it's needed.
- Reports, the quick quote and the prep sheet are only built when she opens them.
- Groceries & prep (folded section): besides the shopping list and what she spent,
  "Hours you actually worked" takes whole-job prep and cooking hours per menu day (one
  row for all cooking days when there's a single menu). Blank fields use the estimate.
  You keep then shows pay per hour on the hours she really worked, and Reports uses them.
- Meal subscriptions (Reports): regular clients with no quote. Each has a name, dietary
  notes, delivery days, a weekly price and a start (and optional end) date. They show
  on the Upcoming calendar in purple on their delivery days, and the card totals the
  weekly and monthly amount. Stored on the sheet's Meal subscriptions tab (one row each:
  name, price per week, delivery days, dietary notes, starts, ends, active), so every
  device sees them. Edit them in Reports or straight in the tab.
- Meal subscriptions are set in weeks (blank = ongoing); the app shows the end date (start + weeks) and expected revenue (price per week × weeks). The sheet keeps the end date.
- Meal subscription types (e.g. Postpartum box, Family dinners) are named in Reports. Each
  subscription can have a type, dietary needs (the same toggles as quotes), delivery days,
  a requested delivery time and delivery instructions. A batch summary shows, per type,
  how many clients on each day and their dietary needs; the calendar shows one chip per
  type per day ("Postpartum box ×2").
- Reports calendar: "This week" (the default) shows details in each day: client, quote and status for jobs; name, delivery time, dietary needs and instructions for meal subscriptions. 30 / 60 / 90 days can look ahead (Upcoming) or back (Past). Click any day to see everything on it, with deliveries sorted by time.
- Reports table headers have info icons saying where each number comes from and how to fill it in.
- Hours you actually worked: "Break out by cooking day" switches from per-menu-day totals to one prep/cooking pair per cooking day (real dates for weekly jobs with a start date, otherwise Day 1, Day 2, …). Both sets are kept; the switch picks which one counts. Blank days use the estimate (total estimated hours ÷ cooking days).
- Meal subscriptions have an Address. Clicking a day in the Reports calendar shows a small map with a pin for each client address that day (quotes use the client address; colours match the calendar), plus a dark diamond for the business address from Settings. Tapping a pin (or Directions in the day list) opens directions: Apple Maps on Apple devices, Google Maps elsewhere. Map: Leaflet with OpenStreetMap tiles; addresses are looked up once with OpenStreetMap's free lookup (Nominatim) and remembered in the browser.
- Meal subscription types each have a colour (Violet, Pink, Gold, Graphite, or up to 2 colours of her own added with + under "Your colours"; pick it under "Meal subscription types"). It's shared via the Settings tab and used on the calendar, legend, map pins and list. The list is grouped by type; each group's header row is its batch plan (clients, $/week, days, dietary needs).
- Meal subscriptions have Portions per delivery (next to price per week). It shows in the list, on calendar cards, in the day panel, and in each type's batch row as portions per delivery day.
- Calendar: quotes are coloured by job type (one-off blue, recurring green), with a small status cell inside each (Quoted, Invoiced, Part paid, Paid). Saved quotes send their job type once Code.gs is redeployed; until then it's worked out from the cooking days.
- Meal subscriptions: a row of week boxes under each one (weeks run from the start date) to tick off who has paid. Shows paid weeks so far and the amount owed, and the total owed across subscriptions. Stored in the sheet's Paid weeks column as each paid week's start date.
- Invoices are Google Docs (not tabs) in the Invoices folder. The Invoices log links each number to its doc and keeps the doc ID; recording a payment adds Paid / Balance due (or Includes tip) under the doc's total. To cancel an invoice, set its status to Void in the log. Older tab invoices keep working.
- Drive: the spreadsheet, the Invoices and Photos folders live in one folder, "Watanabe Kitchen / Xerophyte". After updating Code.gs, run organizeDrive once from the Apps Script editor: it makes the folder, moves everything in, and asks for the new permissions (Google Docs, fetching the logo).
- Photo files are named "Caption · quoteid-photoid.jpg" (the dish name if there's no caption), and renamed whenever the quote is saved after the caption changes.
- Home shows the next 10 days (today first, same detail cards as Reports' This week, loaded after the page) under the buttons, with "Full calendar →". Clicking a day opens it in Reports.
- Day map: black & white tiles, neon pins for clients, a dark diamond for the kitchen, and lettered pins (A / O / F) for up to 5 each of the nearest specialty Asian markets, organic grocers and farmers markets, listed under the day with hours and directions. From OpenStreetMap (Overpass), cached a week per area.
- Calendar legend: Quoted jobs (One-off, Recurring) and Meal subscriptions (by type). Home's Full calendar opens the next 30 days.
- Google Maps (optional): with a Google Maps API key in Settings › Configuration, the day map is a black & white Google map with Google geocoding, and nearby markets come from Places (text search per kind) with that day's hours; Google's terms require Places results to be shown on a Google map. Without a key it uses the free OpenStreetMap version. Key setup: Google Cloud project with billing → enable Maps JavaScript API, Places API (New), Geocoding API → API key restricted to https://axrblk.github.io/* and those three APIs. Results are cached a week per area.
- Links: every screen has its own address (#/quote/Q-0012, #/quote/Q-0012/preview, #/new, #/reports, #/calendar/week|30|past-60, #/calendar/2026-12-09, #/subscriptions, #/subscriptions/<id>, #/settings), and the browser's back button works between them.
- Password: the app asks for a password once per device (default "niki"; change it in Settings › Configuration). Only a SHA-256 hash is stored, shared via the Settings tab. It's a light lock on a static site; the sheet's access key is what actually protects the data.
- Quick quote (image): the receipt as a PNG at 4× (1306 px wide), via vendor/html-to-image.js (MIT, loaded on demand). Phones get the share sheet; computers download it. The PDF button next to it still prints the receipt as a PDF.
- Recommended markets: the 5 nearest, farmers markets and specialty Asian markets first (organic grocers fill any gap). Clicking a market pin shows its name, category and hours with a "Let's go!" button for directions.
- Client pins: a little P-Chan on a circle in the client's colour (meal subscription type or job type); clicking any pin (client, kitchen, market) opens a card saying what it is, with Let's go! for directions. Cards don't scroll.
- Bill at (quoted / actual): a small table in the summary and the invoice window, one row for groceries (estimate vs spent) and one for labor (quoted hours vs hours actually worked). Tap a cell to choose; actual is only available once recorded. The choice is saved with the quote, drives "You keep" and is what Create invoice bills; markup follows what's billed.
- Deposits: on a saved quote, "Record deposit received" (amount defaults to the quote's deposit %, plus the date) writes Deposit paid / Deposit paid on in the Quotes tab. Create invoice then offers "Apply the deposit": the invoice (doc, log's Deposit applied column, PDF) shows Deposit received and Amount due, and Mark paid / Partly paid / tip are measured against the amount due. Saved quotes and Reports count the deposit as money received.
- Updates: index.html loads app.js/styles.css/calc.js with ?v=<version>, and version.json holds the same version. The app checks version.json (uncached) on load and on returning to the tab, and shows "A newer version of the app is ready · Reload" when they differ. Bump both together with tools/bump-version.sh <version>.
- Quotes tab also records Hours worked (as entered in the app, including the by-cooking-day breakout), Hours vs estimate, and Billed at (groceries / labor: quoted or actual).
