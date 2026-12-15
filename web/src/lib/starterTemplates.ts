// Starter briefs for the app builder. Each one asks for several things that
// must work together (input, shared state, a chart or derived numbers,
// persistence, export), so it exercises the builder rather than a single widget.
//
// Every brief was run through the live duel pipeline and the winning app was
// opened in a browser and exercised. `honestLimit` records what that testing
// found, so the site only promises what held up.

export interface StarterTemplate {
  id: string;
  mode: "app";
  title: string;
  kind: string;
  tagline: string;
  prompt: string;
  whatYouSee: string;
  honestLimit: string;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: "habit-streaks",
    mode: "app",
    title: "Habit Streak Board",
    kind: "Productivity",
    tagline: "Check-ins, streaks and a weekday chart that move together",
    prompt:
      "Build a habit tracker for a morning routine. I can add a habit with a name and a weekly goal (days per week), then tap any of the last 7 days to check it off. Show each habit's current streak and whether it hit this week's goal, an SVG bar chart of total check-ins per weekday, and an overall consistency percentage that updates live. Save everything so it survives a refresh, and add a Copy week summary button that gives me the week as plain text.",
    whatYouSee:
      "Add a habit, tap days to check them off, and watch the streak, weekly-goal badge, weekday chart and consistency score update at once.",
    honestLimit:
      "Streak counting is the least reliable part; spot-check it against your own check-ins.",
  },
  {
    id: "invoice-builder",
    mode: "app",
    title: "Freelance Invoice Builder",
    kind: "Business tool",
    tagline: "Line items, tax, due date, status and a revenue donut",
    prompt:
      "Build a freelance invoice builder. I enter a client name, an issue date and payment terms in days, then add line items with description, hours and hourly rate. Show subtotal, a tax percentage and a discount I can edit, the grand total, and the computed due date. Let me save the invoice with a status of Draft, Sent or Paid, list all saved invoices, and draw a donut chart of money by status. Make a print-friendly invoice view and a CSV export, and keep invoices after refresh.",
    whatYouSee:
      "Fill in a client and line items, see totals and the due date, save the invoice as Draft, Sent or Paid, and watch the donut and invoice list update.",
    honestLimit:
      "No input validation: a discount larger than the subtotal gives a negative total. Print opens the browser print dialog, which a sandboxed preview can block.",
  },
  {
    id: "trip-splitter",
    mode: "app",
    title: "Trip Expense Splitter",
    kind: "Finance",
    tagline: "Who paid, who shared, and the fewest transfers to settle up",
    prompt:
      "Build a group trip expense splitter. I add the travellers by name, then log each expense with a title, amount, who paid and which people shared it. Work out how much each person has paid versus owes, and show the fewest transfers needed to settle up, such as Sam pays Ana 42.50. Include a bar chart of spend per person, a currency picker that changes the symbol everywhere, the ability to delete an expense and see everything recalculate, saved data after refresh, and a Copy settlement text button.",
    whatYouSee:
      "Add travellers, log shared expenses, and get a settle-up list, a per-person chart and a currency switch that all recalculate when you delete an expense.",
    honestLimit:
      "Verified: the settle-up maths, currency switch and delete-and-recalculate were correct in testing. Equal splits only; no custom shares.",
  },
  {
    id: "recipe-scaler",
    mode: "app",
    title: "Recipe Scaler and Shopping List",
    kind: "Lifestyle",
    tagline: "Scale servings, switch units, merge one shopping list",
    prompt:
      "Build a recipe scaler with a shopping list. I can add recipes with a name and ingredients (quantity, unit, item), change the servings with a stepper and watch every quantity rescale, and switch units between metric and US. Let me tick recipes into a weekly plan, and build one combined shopping list that merges duplicate ingredients across recipes with their scaled totals. I can check items off while shopping, and a progress bar shows how much is left. Include a cooking timer I can start from any step, and save it all after refresh.",
    whatYouSee:
      "Scale servings, switch US and metric, tick recipes into a plan, and get one merged shopping list with a progress bar and a cooking timer.",
    honestLimit:
      "Metric converts cups to millilitres, not grams, so dry ingredients are approximate. Unit merging only works when two recipes use the same unit.",
  },
  {
    id: "sales-pipeline",
    mode: "app",
    title: "Sales Pipeline Board",
    kind: "Business tool",
    tagline: "Drag deals between stages and watch the forecast move",
    prompt:
      "Build a small sales pipeline board. Deals have a company, a value and a stage: Lead, Contacted, Proposal, Won, Lost. I can add a deal, drag it between stages, and edit or delete it. Show each stage's total value and count, a funnel chart, and a weighted forecast that uses an editable win probability per stage. Add a search box that filters the board, a Won-this-month figure, a CSV export, and keep the deals after refresh.",
    whatYouSee:
      "Add and drag deals between five stages, edit win probabilities, and watch stage totals, the weighted forecast, the funnel and CSV export respond.",
    honestLimit:
      "Dragging works with a mouse, not on touch screens. The funnel is drawn as stage blocks rather than a true tapering funnel, and the board scrolls sideways on narrow screens.",
  },
  {
    id: "typing-trainer",
    mode: "app",
    title: "Typing Speed Trainer",
    kind: "Game",
    tagline: "Live WPM and accuracy, personal best, history and a trend chart",
    prompt:
      "Build a typing speed trainer. I pick a difficulty (short, medium or long passage), and while I type it shows live words per minute, accuracy and a countdown, highlighting each character correct or wrong. When a run ends it saves the result, shows my personal best with a new-best badge, lists my last 10 runs, and draws a line chart of my WPM over those runs. Let me retry the same passage or get a new one, toggle a soft key click sound, and keep my history after refresh.",
    whatYouSee:
      "Pick a passage length, type with live WPM, accuracy and a countdown, then see a new-best badge, your last runs and a WPM trend line.",
    honestLimit:
      "Verified: live WPM, accuracy, personal best, run history and the trend chart all worked in testing. Sound is a simple click tone, not a full audio mix.",
  },
];

// Site-wide expectations, written from what was observed rather than hoped for.
export const BUILDER_EXPECTATIONS = {
  headline: "What the builder reliably does today",
  promises: [
    "Writes one self-contained web app (HTML, CSS and JavaScript in a single file) that runs in a sandboxed preview with no server.",
    "Both duelling builders run the same model, so the contest is between their prompts, not their models.",
    "Checks its own work for broken scripts, missing elements and undefined functions, and repairs what it finds before the duel is judged.",
    "If one builder stalls or fails, the other builder's finished app is kept, so a duel does not fail because of one slow side.",
    "Saves data in the visitor's browser only (localStorage). Nothing is stored on a server unless you publish.",
  ],
  limits: [
    "Builders cannot click through their own app, so a build can still contain bugs. Of the six starter briefs, all six loaded and ran without script errors, and the maths-heavy ones checked out, but each has rough edges listed on its card.",
    "A duel takes about two to three minutes. A build that needs a repair pass takes longer.",
    "Apps are single-screen tools and games. No accounts, no live data feeds, no real payments.",
    "Copy, download and print buttons can be blocked inside a sandboxed preview, so apps also show the text to copy by hand.",
    "The self-reported checklist beside each build is the builder's own opinion; trust the preview over the checklist.",
  ],
} as const;
