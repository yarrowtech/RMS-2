import React, { useCallback, useEffect, useState } from "react";
import { getAdminName, getAdminScope, getStoreName, getTenantId, logoutOrReturnToDepartmentSelector } from "../utils/authRedirect";
import { makeStaffTabChecker, getStaffTabsFor } from "../utils/staffTabAccess";
import { useNavigate } from "react-router-dom";
import { API_BASE_URL } from "../config/api.js";
import {
  LineChart, TrendingUp, TrendingDown, Minus, Building2, Wallet, LogOut,
  Search, RefreshCw, AlertTriangle, ShoppingCart, BarChart3,
  UploadCloud, FileSpreadsheet, CheckCircle2, XCircle, Undo2, History, Download, Trash2,
  Warehouse, Scissors, Layers, Settings,
} from "lucide-react";
import {
  Bar, BarChart as RechartsBarChart, CartesianGrid, Legend,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
  Area, AreaChart as RechartsAreaChart, Pie, PieChart as RechartsPieChart, Cell,
} from "recharts";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import InternalNotificationBell from "./InternalNotificationBell.jsx";
import InternalChatPanel from "./InternalChatPanel.jsx";
import CitimartDataHub, { CitimartStoreInventory } from "./CitimartDataHub.jsx";
import ForecastStockGapView from "./ForecastStockGapView.jsx";
import ForecastDataUploadView from "./ForecastDataUploadView.jsx";
import AdminSettings from "./Admin/AdminSettings.jsx";

function getAdminToken() {
  return (
    localStorage.getItem("admin_token") ||
    localStorage.getItem("access_token") ||
    localStorage.getItem("token") ||
    ""
  );
}

async function faFetch(path, options = {}) {
  const token = getAdminToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || "Request failed.");
  return data;
}

/* multipart upload — no JSON Content-Type header, FastAPI sets the boundary */
async function faUpload(path, file, extra = {}) {
  const token = getAdminToken();
  const form = new FormData();
  form.append("file", file);
  Object.entries(extra).forEach(([key, value]) => form.append(key, value));
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    throw new Error(typeof detail === "string" ? detail : detail?.message || "Upload failed.");
  }
  return data;
}

async function faDownload(path, filename) {
  const token = getAdminToken();
  const res = await fetch(`${API_BASE_URL}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error("Could not download the template.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const MENU = [
  { id: "dashboard", label: "Overview", icon: BarChart3 },
  { id: "demand", label: "Demand Forecast", icon: LineChart },
  { id: "vendors", label: "Vendor Ranking", icon: Building2 },
  { id: "purchase", label: "Purchase Plan", icon: Wallet },
  { id: "alerts", label: "Low Stock Alerts", icon: AlertTriangle },
  { id: "stockgap", label: "Stock Gap Report", icon: Warehouse },
  { id: "stockgap-upload", label: "Stock Gap Data Upload", icon: UploadCloud },
];

// Every id a Forecast & Analytics staff login's permissions array can hold
// to narrow which tabs it sees -- see StaffLoginsPanel.jsx's
// DEPARTMENT_TAB_PERMISSIONS["Forecast & Analytics"]. Includes the
// feature-flag-gated ids too (vendor-sales, design-performance, etc.) so a
// tick made before/after those flags are enabled for a tenant still works.
// "settings" is never gated, same convention as every other department.
const FORECAST_TAB_IDS = [
  "dashboard", "demand", "vendors", "purchase", "alerts", "stockgap", "stockgap-upload",
  "vendor-sales", "design-performance", "design-themes", "store-value", "import",
  "citimart-data-hub", "citimart-inventory",
];

const FORECAST_TAB_LABELS = {
  dashboard: "Overview", demand: "Demand Forecast", vendors: "Vendor Ranking", purchase: "Purchase Plan",
  alerts: "Low Stock Alerts", stockgap: "Stock Gap Report", "stockgap-upload": "Stock Gap Data Upload",
  "vendor-sales": "Vendor Sales Ranking", "design-performance": "Design Performance", "design-themes": "Theme Planning",
  "store-value": "Store Stock Value", import: "Data Import",
  "citimart-data-hub": "Citimart Data Hub", "citimart-inventory": "Store-wise Inventory",
};

function StaffNoAccess({ label }) {
  return (
    <div className="fa-panel p-8 text-center">
      <p className="font-black text-slate-800">Not available on this login</p>
      <p className="mt-1 text-sm text-slate-500">This staff login doesn't have access to {label}. Ask your admin to grant it under Staff Logins.</p>
    </div>
  );
}

const SEVERITY_STYLE = {
  critical: "bg-rose-50 text-rose-700 border-rose-200",
  warning: "bg-amber-50 text-amber-700 border-amber-200",
};

const FA_UI_STYLES = `
  .fa-workspace { min-height: 100vh; color: #17213a; background: radial-gradient(circle at 88% -8%, rgba(129,140,248,.16), transparent 32rem), radial-gradient(circle at 38% 0%, rgba(217,70,239,.10), transparent 31rem), #f5f7fb; }
  .fa-workspace .fa-sidebar { width: 280px; background: linear-gradient(165deg, #1e1b4b 0%, #312e81 50%, #6d28d9 145%); box-shadow: 14px 0 40px rgba(15,23,42,.10); }
  .fa-workspace .fa-brand { border: 1px solid rgba(255,255,255,.13); background: rgba(255,255,255,.065); }
  .fa-workspace .fa-nav-item { color: #c7d2fe; border: 1px solid transparent; }
  .fa-workspace .fa-nav-item:hover { background: rgba(255,255,255,.075); color: #fff; }
  .fa-workspace .fa-nav-item-active { color: #fff; border-color: rgba(199,210,254,.22); background: linear-gradient(90deg, rgba(99,102,241,.34), rgba(217,70,239,.26)); box-shadow: 0 8px 18px rgba(2,6,23,.18); }
  .fa-workspace .fa-content { min-width: 0; }
  .fa-workspace .fa-header { background: rgba(255,255,255,.86); border-bottom: 1px solid #e5eaf2; backdrop-filter: blur(14px); }
  .fa-workspace .fa-panel { background: rgba(255,255,255,.94); border: 1px solid #e2e8f0; border-radius: 20px; box-shadow: 0 14px 35px rgba(15,23,42,.07); }
  .fa-workspace input, .fa-workspace select { border-color: #d9e2ef; background: #fbfcfe; color: #17213a; }
  .fa-workspace input:focus, .fa-workspace select:focus { outline: none; border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,.12); }
  .fa-workspace table thead { background: #f6f8fc; }
  .fa-workspace table th { color: #66748d; font-size: .68rem; letter-spacing: .07em; }
  .fa-workspace table td { color: #3b4860; }
  .fa-workspace table tbody tr:hover { background: #f8fbff !important; }
  .fa-workspace .fa-stat-card { border: 1px solid #e4eaf2; background: rgba(255,255,255,.92); border-radius: 18px; box-shadow: 0 12px 26px rgba(15,23,42,.055); }
  @media (max-width: 900px) { .fa-workspace .fa-sidebar { width: 76px; } .fa-workspace .fa-brand-copy, .fa-workspace .fa-nav-label, .fa-workspace .fa-sidebar-note { display: none; } .fa-workspace .fa-nav-item { justify-content: center; padding-left: 0; padding-right: 0; } .fa-workspace .fa-nav-item svg { margin-right: 0; } }
`;

// What each button on a section actually does, when to use it, and when not
// to. Keyed by the sidebar section id; "import" covers all of Data Import's
// sub-tabs since they share one screen.
const BUTTON_GUIDES_FA = {
  "citimart-data-hub": [
    ["Stock / Sales / Purchase upload", "Preview checks the sheet before anything is saved. Commit saves it into a separate, isolated area — it does not touch live POS, billing or stock on its own.", "Upload a fresh Stock sheet regularly; it's the only way stock updates here, there is no automatic feed.", "Re-uploading the exact same file is blocked, so you can't accidentally double-import it."],
    ["Review / sync (on a Stock import)", "Opens the batch so you can check every row matched a real product and store before anything live changes.", "Use it after every Stock import, before relying on the numbers anywhere else.", "A row with no matching product blocks the whole batch — use 'Create missing products' below to fix it, or edit the sheet and re-upload."],
    ["Create missing products from this batch", "Creates a product for any barcode the batch couldn't match, using only the sheet's own data (division, section, vendor, rates).", "Use when sync is blocked only because a barcode is new to the system.", "It does not fix ambiguous or conflicting rows — those need a person to sort out."],
    ["Approve and sync to live POS & Inventory", "Writes the batch's quantities into the real stock used by billing and store transfer.", "Only after the batch shows no unresolved problems.", "Needs the Inventory department/permission. Only the rows in this batch change — nothing else is touched."],
    ["Guarded rollback", "Restores stock to exactly what it was before this batch's sync.", "If a sync was a mistake.", "Refuses to run if POS, a transfer, or anything else changed that stock since the sync — it won't silently overwrite someone else's change."],
    ["Review / sync (on a Purchase/GRC import)", "Works the same as Stock's review and sync, with one key difference: a receipt is ADDED to existing stock, never replaces it.", "Use it after importing a Purchase/GRC file, to credit the received quantity into the right store or into Central Inventory.", "'Stockpoint' in your sheet tells it where — a real store name, or words like Warehouse/Central/HQ for Central Inventory's Main Warehouse."],
    ["Purchase plan", "Suggests a reorder quantity per item from sell-through vs current stock, over the look-back window you choose.", "Check it regularly; always sense-check before actually ordering.", "Once an item is synced (above), its current stock switches to the live figure automatically — shown as a 'Live' or 'Snapshot' tag on each row."],
    ["Purchase plan filters", "Narrows the plan to one Division, Section, Department, Design No., Size or Vendor, typed as free text.", "Use to focus on one category before ordering.", "Matching is exact, not partial — so 'Menswear' won't also catch 'Womenswear'."],
    ["Show vendor (once onboarded)", "Adds a Vendor column and a vendor ranking table, built from the same purchase history.", "Turn on once you've onboarded vendors below.", "A vendor's grade (A/B/C) reflects how much of its sales were on promotion — a vendor that only moves stock on discount is never graded A, however many units it sold."],
    ["Vendors seen in purchase history / Onboard selected", "Lists every vendor name found in your Purchase/GRC imports and lets you add them to the system.", "Tick the ones you want and onboard them so the Purchase Plan can show their status.", "Onboarding only sets them to Pending — the normal Approve step is still required before they can receive orders or get paid."],
  ],
  "citimart-inventory": [
    ["Summary cards", "The three top cards total stock value, units and matching rows across whatever filters are currently applied.", "Check these first for a quick read before scrolling the table.", "They update live as you change filters — they are not a separate, fixed total."],
    ["Store cards", "Each card totals one store's stock value, item count, and units.", "Click a card to filter the table to that store; click again to clear it.", "A store with no imported stock yet won't show a card."],
    ["Division / Section / Department / Vendor filters", "Dropdowns built from the values actually present in your imported data — nothing is typed free-hand.", "Combine them with Search and the store filter to narrow down to one exact slice.", "Selecting a filter reloads the list immediately; Search needs Enter or the Apply button."],
    ["Live / Snapshot tag", "Shows whether this row's quantity is the real, live stock (after syncing in the Data Hub) or the import snapshot.", "Trust 'Live' rows first if the two ever look different.", "An item only becomes 'Live' after it has been reviewed and explicitly synced in the Citimart Data Hub tab — importing alone is not enough."],
  ],
  "vendor-sales": [
    ["How ranking works", "Ranks vendors inside each department and section by full-price units sold in the chosen period.", "Use it to see which vendor's designs actually sell at full price in each section.", "Promotion sales never count toward the rank. They are shown beside it so you can see how much a vendor relies on discounts."],
    ["Full-price vs promotion", "A sale line counts as promotion when it has a discount above ₹0.50. Everything else is full price.", "Look at the promo share before trusting a vendor's rank.", "A high promo share means the sales were discounted, so the vendor may look stronger than it is at normal price."],
    ["Returns", "Returned units are subtracted from the same vendor and design.", "Nothing to do; it's automatic.", "A design with many returns can drop in rank even if it sold well."],
    ["Vendor source", "Taken from the latest goods receipt for that item, falling back to the product master.", "Check this when a vendor looks wrong: the vendor is the one on the most recent receipt.", "Items with no receipt or master vendor appear under Unassigned vendor."],
    ["Period and expand", "Pick 30, 90, 180 or 365 days. Click a vendor row to see its designs.", "Start with 90 days; use 365 days to smooth out seasonal swings.", "The period is a look-back from today, not a calendar month."],
  ],
  dashboard: [
    ["Alert banner", "Jumps to Low Stock Alerts when items are projected to run low.", "Click it to see which items and why.", "It's a shortcut, not a live count — the number comes from the last daily automation run."],
    ["Hierarchy filters", "Narrows the \"top 5\" table to one Division/Section/Department/Design/Vendor.", "Use to check a specific area instead of the whole tenant.", "Doesn't change the alert count above it — that's always tenant-wide."],
  ],
  demand: [
    ["Lookback selector", "Chooses how many days of sales history the forecast is built from (30–365).", "Use a longer window for slow-moving items, shorter for fast-moving ones.", ""],
    ["Refresh", "Reloads the forecast for the current lookback.", "Use after a new sale or stock change to see it reflected.", "Nothing here auto-refreshes live — it's computed on load/refresh, not pushed."],
    ["Hierarchy filters + search", "Narrows the table to a Division/Section/Department/Design/Vendor or free-text match.", "Use to review one area at a time.", "Display-only — never changes the underlying forecast, only what's shown."],
    ["Clear filters", "Resets search and every filter dropdown.", "Use to get back to the full list.", ""],
  ],
  vendors: [
    ["Citimart period", "Chooses how many days of imported Day-wise Sales are included in the vendor ranking.", "Use 30 days for recent movement or 90–365 days for a more stable comparison.", "Future-dated sales and rows without a vendor are excluded."],
    ["Citimart ranking", "Ranks vendors by full-price quantity sold. Promotion quantity, sales value, item count and design count are shown as evidence but promotion units do not improve rank.", "Use it to identify vendors whose products sell without relying on discounting.", "This is sales performance, not an approved-vendor, delivery-time or catalogue-price score."],
    ["Search (non-Raphaaa)", "Looks up approved vendors selling a matching product/category.", "Type a product name or category first, then search.", "Only vendors with an Approved relationship to you appear — this isn't a general vendor directory."],
    ["Result filters (non-Raphaaa)", "Narrows the search results by vendor or catalogue category.", "Use after searching.", "Changes nothing about the ranking score."],
    ["Comparison / Periods (Raphaaa)", "Chooses which completed years or seasons the ranking is built from.", "Use at least 2 periods for a fair comparison.", ""],
    ["Recalculate (Raphaaa)", "Re-runs the ranking for the chosen periods.", "Use after changing Comparison/Periods.", ""],
    ["Ranking measure (Raphaaa)", "Switches what vendors are sorted by (net sales, units, discount, purchase qty/amount).", "Use to answer a different question, e.g. \"who costs us the most in discounts.\"", "There's no single blended score — changing this genuinely changes the order, it isn't cosmetic."],
    ["Product filters (Raphaaa)", "Narrows the vendor ranking to one hierarchy group.", "Use to rank vendors within just one department, for example.", ""],
  ],
  purchase: [
    ["Citimart data used", "Uses Citimart Day-wise sales inside the selected lookback, current synced stock by barcode, and Product Master cost price. The uploaded closing amount is not used to calculate purchase quantity, and Purchase/GRC history is not used.", "Check these three sources first when an item or quantity looks wrong.", "Do not expect an item with no positive sales, no shortage, or no positive cost price to appear."],
    ["Citimart demand forecast", "For each barcode, RMS totals units sold by active sales week. Next-week demand is the average of its latest 3 active sales weeks (or all available active weeks when fewer than 3 exist). Selling price is Net Amount divided by sold quantity.", "Choose a lookback that represents current demand; a shorter window reacts faster and a longer one includes older selling patterns.", "Weeks with no recorded sale are not inserted as zero weeks. The calculation considers only the top 200 barcodes by units sold in the lookback."],
    ["Citimart quantity to buy", "Recommended quantity = round up (next-week demand - current on-hand stock). When Store is All, on-hand includes Central Inventory plus every store; when one store is selected, only that store's stock is subtracted.", "Use the store selector when preparing a location-specific order.", "The result is a one-next-week shortage recommendation, not a safety-stock, lead-time, MOQ, pack-size or closing-amount formula."],
    ["Citimart ROI ranking", "Unit margin = average selling price - Product Master cost. Expected profit = recommended quantity × unit margin. ROI = expected profit ÷ line cost, where line cost = quantity × cost. Lines are ranked from highest ROI to lowest.", "Use the ranking to spend a limited budget on higher-return shortages first.", "A negative margin can produce a negative ROI; review the result before ordering."],
    ["How the budget is filled", "RMS takes ranked lines in order until the entered budget is used. If the next full line does not fit, it buys the largest whole quantity that fits and marks that line Partial; cheaper later lines are not searched first.", "Enter a budget greater than 0, then select Build plan.", "This creates a recommendation only. It does not create a PO or change stock."],
    ["Why an item may be missing", "An item is excluded when it is outside the lookback/top-200 scope, has no positive forecast, current stock already covers forecast demand, or Product Master cost is zero/missing.", "Compare its barcode across Day-wise Sales, synced Stock and Product Master.", "Do not fix a missing item by changing the uploaded closing amount; closing amount is not an input to this plan."],
    ["Comparison / Periods (Raphaaa)", "Chooses which completed years or winter seasons the plan compares.", "Use at least 2 periods.", ""],
    ["Recalculate (Raphaaa)", "Re-runs the whole purchase plan for the chosen periods.", "Use after changing Comparison/Periods.", ""],
    ["Purchase-plan filters", "Narrows every card, chart, table and CSV export below to one hierarchy/vendor/promotion/confidence group.", "Use before exporting, so the CSV matches what you're reviewing.", "This is the one screen where filters DO change the export — unlike most other filters in this department, which are display-only."],
    ["Promotion filters (Raphaaa)", "Narrows the Promotion evidence table by promotion name/type.", "Use to check one campaign's real numbers.", ""],
    ["Export filtered CSV", "Downloads exactly the rows currently visible after your filters.", "Use once you've filtered to what you actually want to hand to Procurement.", "Change filters first — this doesn't export everything, only what's on screen."],
    ["Export CSV (Ageing — Raphaaa)", "Downloads the old-stock clear-out list separately from the purchase plan.", "Use to send a discount/clearance list to Merchandising.", "This stock is never included in the main purchase quantity — it's reported, not subtracted from what to buy."],
  ],
  alerts: [
    ["Refresh", "Reloads the saved daily alert calculation.", "Use to confirm you're seeing today's run.", "There is no \"acknowledge\" or \"resolve\" button — an alert simply disappears once stock is replenished or the item is no longer projected to run out within 14 days."],
    ["Alert filters", "Narrows the list by location, severity, or (Raphaaa) hierarchy/vendor.", "Use to focus on one store or one severity.", ""],
  ],
  "design-performance": [
    ["Years shown", "Chooses how many financial years of sales history are displayed per design.", "Use more years for a slow-selling classic, fewer for a fast-changing style.", ""],
    ["Good seller = top %", "Sets what fraction of each department's designs (by quantity) count as \"good sellers\".", "Lower it if too many marginal designs are being marked good; raise it if too few are.", ""],
    ["Unless it fell more than %", "A good seller is disqualified if its latest year fell by more than this against the year before.", "Lower it to be stricter about declining designs.", ""],
    ["Recalculate", "Re-runs the whole view with the current settings.", "Use after changing any of the three selectors above.", ""],
    ["Design filters", "Narrows the table (and the CSV export) to one hierarchy/vendor/action group.", "Use before exporting.", ""],
    ["Export filtered CSV", "Downloads exactly the filtered rows shown.", "Use to hand a stitch/buy/clear list to Production or Procurement.", ""],
  ],
  "design-themes": [
    ["Years shown / Good seller / Unless it fell", "Same three settings as Design Performance - they decide which designs count as good sellers and how much is needed.", "Change them here only if you also want the same numbers in Design Performance to match.", ""],
    ["Recalculate", "Re-runs the theme roll-up with the current settings.", "Use after changing any of the three selectors.", ""],
    ["Theme row (click)", "Shows that theme's designs in the table below.", "Use to see which designs in a theme need stitching, buying, clearing or a tech pack release.", "Click the same row again, or 'All themes', to see every design."],
    ["Theme source", "A design's theme comes from its tech pack's saved theme tag, or its Collection text if no tag is saved (WINTER24 and WINTER 2024 are treated as one).", "Use 'Save tag' on a theme, or 'Change theme' on a design, so the theme no longer depends on Collection wording.", "Designs with no tech pack land in 'No theme' and can't be tagged. Nothing is guessed."],
    ["Save tag", "Stores the theme name on the tech pack(s) of the designs that only had it from Collection text.", "Use once a theme looks right, so it stays put if the Collection text is edited.", "Tech packs already linked to a Design & Pattern theme are left alone."],
    ["Change theme", "Moves one design to another theme (or a new one you type). Leave it blank and save to clear the tag.", "Use when a design sits under the wrong theme.", "Only designs that have a tech pack can be changed."],
    ["New design", "Creates a design project (status: Idea) in Design & Pattern with this theme filled in.", "Use when a theme needs more designs.", "Needs Design & Pattern access. Nothing is created until you click 'Create design project'."],
  ],
  "store-value": [
    ["Refresh", "Reloads recorded on-hand quantity and stock value for every location.", "Use after a stock import or a known stock change.", "Same figures as HQ Admin's Store-wise Inventory — this doesn't compute anything independently."],
  ],
  import: [
    ["Template (Sales / Stock / Unstitched tabs)", "Downloads a blank CSV with the exact expected column headers.", "Use before your first import, or if a column keeps failing to match.", "Keep the header row unchanged — that's what RMS matches against."],
    ["Choose a file", "Selects and validates a file, showing a preview. Nothing is written yet.", "Use to check the preview and error rows before committing anything.", ""],
    ["Fabric Consume is… (Unstitched tab)", "Tells RMS whether the number in that column is the total for the row's PCS, or the amount for one piece.", "Match it to how your sheet is actually laid out.", "Getting this backwards silently multiplies or divides your fabric totals by the PCS count."],
    ["Commit", "Actually writes the previewed rows into RMS.", "Use only after reviewing the preview summary and error rows.", "Sales/stock/unstitched each commit is reversible from History, but always review first — don't commit just to \"see what happens\"."],
    ["Cancel", "Discards the current file/preview without writing anything.", "Use if the preview doesn't look right.", ""],
    ["Apply (Product cleanup)", "Rewrites imported product names/hierarchy using the Sales file's own category columns.", "Use once, after importing sales, to clean up code-only names.", "Never changes stock, barcodes or prices — only display fields."],
    ["Roll back (History)", "Reverts a committed import to its exact previous values.", "Use if an import was wrong.", "Only reverts rows this batch still owns — if something else has since overwritten a row, that row is left alone rather than guessed at."],
    ["Delete (History)", "Removes a history log entry.", "Use only after rolling back — it's disabled until then.", "This never touches stock/sales data, only the audit log line."],
    ["Download CSV (History)", "Exports the whole import history log.", "Use for an audit trail outside RMS.", ""],
  ],
};

function SectionButtonGuide({ id, isCitimart = false, raphaaaMode = false }) {
  const rows = BUTTON_GUIDES_FA[id]?.filter(([name]) => {
    if (isCitimart) return !name.includes("(Raphaaa)") && !name.includes("(non-Raphaaa)");
    if (raphaaaMode) return !name.includes("(non-Raphaaa)") && !name.startsWith("Citimart ");
    return !name.includes("(Raphaaa)") && !name.startsWith("Citimart ");
  });
  if (!rows) return null;
  return (
    <details className="mb-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-xs font-bold uppercase tracking-wide text-slate-500 hover:bg-slate-50">
        <FileSpreadsheet size={13} /> What each button does
      </summary>
      <div className="divide-y divide-slate-100 border-t border-slate-100">
        {rows.map(([name, what, use, avoid]) => (
          <div key={name} className="grid gap-2 p-4 sm:grid-cols-[200px_1fr] sm:gap-4">
            <p className="text-sm font-black text-slate-900">{name}</p>
            <div className="space-y-1 text-sm leading-6 text-slate-600">
              <p>{what}</p>
              <p><span className="font-bold text-emerald-700">Use when:</span> {use}</p>
              {avoid && <p><span className="font-bold text-rose-700">Don't:</span> {avoid}</p>}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

function ErrorBanner({ message }) {
  if (!message) return null;
  return <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-600">⚠ {message}</div>;
}

function TrendBadge({ trend }) {
  const cfg = {
    rising: { icon: TrendingUp, cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
    falling: { icon: TrendingDown, cls: "bg-rose-50 text-rose-700 border-rose-200" },
    stable: { icon: Minus, cls: "bg-slate-100 text-slate-600 border-slate-200" },
  }[trend] || { icon: Minus, cls: "bg-slate-100 text-slate-600 border-slate-200" };
  const Icon = cfg.icon;
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${cfg.cls}`}><Icon size={11} />{trend}</span>;
}

/* ── Dashboard ── */
function fmtPct(pct) {
  if (pct === null || pct === undefined) return "no prior data";
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

function DashboardView({ onNavigate, raphaaaMode = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});

  useEffect(() => {
    faFetch("/api/forecast-analytics/dashboard")
      .then((r) => setData(r))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const demandRows = data?.top_forecasted_items || [];
  const visibleDemandRows = filterProductRows(demandRows, search, filters, BASIC_PRODUCT_FILTERS).slice(0, 5);
  const PIE_COLORS = ["#4f46e5", "#7c3aed", "#0ea5e9", "#14b8a6", "#f59e0b", "#f43f5e", "#64748b", "#a855f7"];

  const exportOverviewPdf = () => {
    if (!data) return;
    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    doc.setFontSize(14);
    doc.text("Forecast & Analytics — Overview Report", 40, 40);
    doc.setFontSize(10);
    doc.text(`Window: last ${data.sales_kpis?.lookback_days || 90} days  |  Generated: ${new Date().toLocaleString("en-IN")}`, 40, 58);
    autoTable(doc, {
      startY: 75,
      head: [["Metric", "Value", "vs previous period"]],
      body: [
        ["Revenue", `₹${(data.sales_kpis?.total_revenue || 0).toLocaleString("en-IN")}`, fmtPct(data.sales_kpis?.revenue_change_pct)],
        ["Units sold", (data.sales_kpis?.total_units_sold || 0).toLocaleString("en-IN"), fmtPct(data.sales_kpis?.units_change_pct)],
        ["Bills", (data.sales_kpis?.bill_count || 0).toLocaleString("en-IN"), fmtPct(data.sales_kpis?.bills_change_pct)],
        ["Approved vendors", String(data.active_vendor_count ?? 0), "-"],
        ["Low stock alerts", String(data.low_stock_alert_count ?? 0), "-"],
      ],
      styles: { fontSize: 9 },
      headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255] },
    });
    if (data.division_breakdown?.length) {
      autoTable(doc, {
        startY: doc.lastAutoTable.finalY + 20,
        head: [["Division", "Units sold"]],
        body: data.division_breakdown.map((r) => [r.division, r.qty]),
        styles: { fontSize: 9 },
        headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255] },
      });
    }
    doc.save(`forecast-analytics-overview_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-6">
      <ErrorBanner message={error} />
      <section className="overflow-hidden rounded-[22px] border border-slate-200 bg-gradient-to-br from-indigo-950 via-violet-900 to-fuchsia-900 px-6 py-7 text-white shadow-[0_16px_35px_rgba(15,23,42,.14)] sm:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[.18em] text-indigo-200">Forecast & Analytics</p>
            <h3 className="mt-1 text-xl font-bold">Department overview — last {data?.sales_kpis?.lookback_days || 90} days</h3>
            <p className="mt-1 text-sm text-indigo-100/75">Real sales, demand forecasting and purchase signals, not mock data.</p>
          </div>
          {!loading && data && (
            <button type="button" onClick={exportOverviewPdf} className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/20">
              <Download size={14} /> Export report
            </button>
          )}
        </div>
      </section>

      {!loading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Revenue", `₹${(data?.sales_kpis?.total_revenue || 0).toLocaleString("en-IN")}`, Wallet, "bg-emerald-50 text-emerald-600", data?.sales_kpis?.revenue_change_pct],
            ["Units sold", (data?.sales_kpis?.total_units_sold || 0).toLocaleString("en-IN"), ShoppingCart, "bg-indigo-50 text-indigo-600", data?.sales_kpis?.units_change_pct],
            ["Bills", (data?.sales_kpis?.bill_count || 0).toLocaleString("en-IN"), FileSpreadsheet, "bg-sky-50 text-sky-600", data?.sales_kpis?.bills_change_pct],
            ["Approved vendors", data?.active_vendor_count ?? 0, Building2, "bg-violet-50 text-violet-600", null],
          ].map(([label, value, Icon, tone, pct]) => (
            <div key={label} className="fa-stat-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</p>
                  <p className="mt-1 text-xl font-black text-slate-900">{value}</p>
                  {pct !== null && pct !== undefined && (
                    <span className={`mt-1 inline-flex items-center gap-1 text-[11px] font-bold ${pct >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                      {pct >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />} {Math.abs(pct)}% vs prior period
                    </span>
                  )}
                </div>
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${tone}`}><Icon size={18} /></span>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && Boolean(data?.sales_kpis?.trend?.length) && (
        <div className="fa-panel p-5">
          <h4 className="text-sm font-bold text-slate-900">Revenue trend</h4>
          <p className="mt-0.5 text-xs text-slate-500">Daily revenue across the lookback window.</p>
          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <RechartsAreaChart data={data.sales_kpis.trend} margin={{ top: 5, right: 24, left: 8, bottom: 5 }}>
                <defs>
                  <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#4f46e5" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} minTickGap={24} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => `₹${Number(v).toLocaleString("en-IN")}`} />
                <Area type="monotone" dataKey="revenue" name="Revenue" stroke="#4f46e5" fill="url(#revenueFill)" strokeWidth={2} />
              </RechartsAreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        {!loading && Boolean(demandRows.length) && (
          <div className="fa-panel p-5 lg:col-span-3">
            <h4 className="text-sm font-bold text-slate-900">Top demand — weekly average units</h4>
            <p className="mt-0.5 text-xs text-slate-500">Same items as the table below, visualized by sales volume.</p>
            <div className="mt-4 h-64">
              <ResponsiveContainer width="100%" height="100%">
                <RechartsBarChart data={demandRows.slice(0, 8).map((r) => ({ name: (r.name || r.barcode || "").slice(0, 18), avg_weekly_qty: r.avg_weekly_qty }))} layout="vertical" margin={{ top: 5, right: 24, left: 8, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="avg_weekly_qty" name="Weekly avg units" fill="#4f46e5" radius={[0, 5, 5, 0]} />
                </RechartsBarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {!loading && Boolean(data?.division_breakdown?.length) && (
          <div className="fa-panel p-5 lg:col-span-2">
            <h4 className="text-sm font-bold text-slate-900">Sales by division</h4>
            <p className="mt-0.5 text-xs text-slate-500">Units sold in the lookback window.</p>
            <div className="mt-4 h-64">
              <ResponsiveContainer width="100%" height="100%">
                <RechartsPieChart>
                  <Pie data={data.division_breakdown} dataKey="qty" nameKey="division" innerRadius={45} outerRadius={80} paddingAngle={2}>
                    {data.division_breakdown.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </RechartsPieChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {!loading && data?.top_vendor && (
        <div className="fa-panel flex items-center justify-between gap-3 p-5">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-600"><Building2 size={18} /></span>
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Top vendor by volume</p>
              <p className="mt-0.5 text-sm font-black text-slate-900">{data.top_vendor.name} — {data.top_vendor.qty_sold.toLocaleString("en-IN")} units sold</p>
            </div>
          </div>
          <button type="button" onClick={() => onNavigate?.("vendors")} className="text-xs font-bold text-indigo-600 hover:text-indigo-800 whitespace-nowrap">Open Vendor Ranking →</button>
        </div>
      )}

      {!loading && Boolean(data?.low_stock_alert_count) && (
        <button
          type="button"
          onClick={() => onNavigate?.("alerts")}
          className="flex w-full items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-left transition hover:bg-rose-100"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-rose-800">{data.low_stock_alert_count} item{data.low_stock_alert_count === 1 ? "" : "s"} projected to run low on stock</p>
            <p className="mt-0.5 text-xs text-rose-600">Based on current stock vs. average daily sales — updated by the daily automation run. View details →</p>
          </div>
        </button>
      )}

      {raphaaaMode && !loading && (
        <ProductFilterPanel
          rows={demandRows} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters}
          fields={BASIC_PRODUCT_FILTERS}
          title="Overview product filters"
          description="Choose a hierarchy or supplier to see its five highest-demand products. The alert count above remains the tenant-wide total."
        />
      )}

      <div className="fa-panel overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4"><h4 className="text-sm font-bold text-slate-900">Top 5 items by recent demand</h4></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{["Item", "SKU", "Weekly avg", "Next-period forecast", "Trend"].map((h) => <th key={h} className="px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">Loading…</td></tr>
                : !visibleDemandRows.length ? <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">{demandRows.length ? "No products match the selected filters." : "No sales history yet in the lookback window."}</td></tr>
                : visibleDemandRows.map((row) => (
                  <tr key={row.barcode}>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">
                      {row.name || row.barcode}
                      {raphaaaMode && <span className="mt-0.5 block text-[10px] font-normal text-slate-400">{[row.section, row.department, row.design_no, row.brand, row.size].filter(Boolean).join(" / ")}</span>}
                      {raphaaaMode && row.vendor_name && <span className="block text-[10px] font-semibold text-blue-600">Supplier: {row.vendor_name}</span>}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{row.sku}</td>
                    <td className="px-4 py-2.5">{row.avg_weekly_qty}</td>
                    <td className="px-4 py-2.5 font-bold">{row.forecast_next_period_qty}</td>
                    <td className="px-4 py-2.5"><TrendBadge trend={row.trend} /></td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {!loading && Boolean(data?.top_restock_candidates?.length) && (
        <div className="fa-panel overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h4 className="text-sm font-bold text-slate-900">Worth restocking right now</h4>
            <button type="button" onClick={() => onNavigate?.("purchase")} className="text-xs font-bold text-indigo-600 hover:text-indigo-800">Build full purchase plan →</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr>{["Item", "Recommended qty", "Line cost", "Expected profit", "ROI"].map((h) => <th key={h} className="px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.top_restock_candidates.map((row) => (
                  <tr key={row.barcode}>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{row.name || row.barcode}</td>
                    <td className="px-4 py-2.5">{row.recommended_qty}</td>
                    <td className="px-4 py-2.5">₹{row.line_cost.toLocaleString("en-IN")}</td>
                    <td className="px-4 py-2.5 font-bold text-emerald-700">₹{row.expected_profit.toLocaleString("en-IN")}</td>
                    <td className="px-4 py-2.5">{(row.roi * 100).toFixed(0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data?.footfall && !data.footfall.available && (
        <div className="fa-stat-card flex items-start gap-3 p-5">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="text-sm font-bold text-slate-900">Footfall isn't tracked yet</p>
            <p className="mt-1 text-xs leading-5 text-slate-500">{data.footfall.message}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Demand Forecast ── */
const FORECAST_FILTERS = [
  ["division", "Division"], ["section", "Section"], ["department", "Department"],
  ["design_no", "Design No."], ["brand", "Brand"], ["style", "Style"],
  ["product_type", "Type"], ["size", "Size"], ["vendor_name", "Vendor"],
];

const BASIC_PRODUCT_FILTERS = [
  ["division", "Division"], ["section", "Section"], ["department", "Department"],
  ["design_no", "Design No."], ["brand", "Brand"], ["vendor_name", "Vendor"],
];
const VENDOR_RESULT_FILTERS = [["vendor_name", "Vendor"], ["category", "Category"]];
const ALERT_BASE_FILTERS = [["store_name", "Location"], ["severity", "Severity"]];
const PLAN_BASE_FILTERS = [["trend", "Trend"]];

function filterProductRows(rows, search, filters, fields) {
  const wanted = search.trim().toLowerCase();
  return rows.filter((row) => {
    if (wanted && ![
      row.name, row.item_name, row.sku, row.barcode, row.design_no,
      row.vendor_name, row.category, row.store_name, row.severity,
      row.tech_pack_no,
    ].some((value) => String(value || "").toLowerCase().includes(wanted))) return false;
    return fields.every(([key]) => !filters[key] || String(row[key] || "") === String(filters[key]));
  });
}

function ProductFilterPanel({ rows, search, setSearch, filters, setFilters, fields, title, description }) {
  const options = React.useMemo(() => Object.fromEntries(
    fields.map(([key]) => [key, [...new Set(rows.map((row) => row[key]).filter((value) => value !== "" && value != null))]
      .sort((a, b) => String(a).localeCompare(String(b)))])
  ), [rows, fields]);
  const count = filterProductRows(rows, search, filters, fields).length;

  return (
    <div className="fa-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h4 className="text-sm font-bold text-slate-900">{title}</h4><p className="mt-0.5 text-xs text-slate-500">{description}</p></div>
        <button type="button" onClick={() => { setSearch(""); setFilters({}); }} className="text-xs font-bold text-indigo-600 hover:text-indigo-800">Clear filters</button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <div className="relative sm:col-span-2">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product, SKU, barcode, design or vendor" className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm" />
        </div>
        {fields.map(([key, label]) => (
          <select key={key} value={filters[key] || ""} onChange={(e) => setFilters((old) => ({ ...old, [key]: e.target.value }))} className="rounded-lg border px-2.5 py-2 text-sm">
            <option value="">All {label}</option>
            {(options[key] || []).map((value) => <option key={String(value)} value={String(value)}>{value}</option>)}
          </select>
        ))}
      </div>
      <p className="mt-3 text-xs font-semibold text-slate-400">Showing {count} of {rows.length} records.</p>
    </div>
  );
}

function DemandForecastView({ raphaaaMode = false }) {
  const [rows, setRows] = useState([]);
  const [lookbackDays, setLookbackDays] = useState(90);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const r = await faFetch(`/api/forecast-analytics/demand-forecast?lookback_days=${lookbackDays}&limit=${raphaaaMode ? 1000 : 50}`);
      setRows(r.data || []);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [lookbackDays, raphaaaMode]);

  useEffect(() => { load(); }, [load]);

  const filterOptions = React.useMemo(() => Object.fromEntries(
    FORECAST_FILTERS.map(([key]) => [key, [...new Set(rows.map((row) => row[key]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)))])
  ), [rows]);

  const filteredRows = React.useMemo(() => {
    const wanted = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (wanted && ![row.name, row.sku, row.barcode, row.design_no, row.vendor_name]
        .some((value) => String(value || "").toLowerCase().includes(wanted))) return false;
      return FORECAST_FILTERS.every(([key]) => !filters[key] || row[key] === filters[key]);
    });
  }, [rows, search, filters]);

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h4 className="text-sm font-bold text-slate-900">Demand forecast</h4>
          <p className="mt-0.5 text-xs text-slate-500">Simple moving average over the last 3 weeks of real sales, per item.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-bold text-slate-500">Lookback</label>
          <select value={lookbackDays} onChange={(e) => setLookbackDays(Number(e.target.value))} className="rounded-lg border px-2.5 py-1.5 text-sm">
            {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
          <button onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><RefreshCw size={13} /> Refresh</button>
        </div>
      </div>

      {raphaaaMode && (
        <div className="fa-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">Product hierarchy filters</h4>
              <p className="mt-0.5 text-xs text-slate-500">Segregate imported products by the Division, Section, Department and category hierarchy from your Sales Excel.</p>
            </div>
            <button type="button" onClick={() => { setSearch(""); setFilters({}); }} className="text-xs font-bold text-indigo-600 hover:text-indigo-800">Clear filters</button>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <div className="relative sm:col-span-2">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Product, SKU, barcode, design or vendor" className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm" />
            </div>
            {FORECAST_FILTERS.map(([key, label]) => (
              <select key={key} value={filters[key] || ""} onChange={(e) => setFilters((old) => ({ ...old, [key]: e.target.value }))} className="rounded-lg border px-2.5 py-2 text-sm">
                <option value="">All {label}</option>
                {(filterOptions[key] || []).map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            ))}
          </div>
          <p className="mt-3 text-xs font-semibold text-slate-400">Showing {filteredRows.length} of {rows.length} forecasted products.</p>
        </div>
      )}

      <div className="fa-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{["Item", "SKU", "Weeks active", "Weekly avg", "Forecast (next)", "Trend", "Avg price", "Avg cost", "Margin/unit"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">Loading…</td></tr>
                : filteredRows.length === 0 ? <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">{rows.length ? "No products match the selected hierarchy filters." : "No sales history in this window yet."}</td></tr>
                : filteredRows.map((row) => (
                  <tr key={row.barcode}>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">
                      {row.name || row.barcode}
                      {raphaaaMode && <span className="mt-0.5 block text-[10px] font-normal text-slate-400">{[row.division, row.section, row.department, row.design_no, row.style, row.product_type, row.size].filter(Boolean).join(" / ")}</span>}
                      {raphaaaMode && row.vendor_name && <span className="mt-0.5 block text-[10px] font-semibold text-blue-600">Supplier: {row.vendor_name}{!row.vendor_linked ? " · imported/unlinked" : ""}</span>}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">{row.sku}</td>
                    <td className="px-4 py-2.5">{row.weeks_active}</td>
                    <td className="px-4 py-2.5">{row.avg_weekly_qty}</td>
                    <td className="px-4 py-2.5 font-bold">{row.forecast_next_period_qty}</td>
                    <td className="px-4 py-2.5"><TrendBadge trend={row.trend} /></td>
                    <td className="px-4 py-2.5">₹{row.avg_selling_price}</td>
                    <td className="px-4 py-2.5">₹{row.avg_cost_price}</td>
                    <td className="px-4 py-2.5 font-semibold text-emerald-700">₹{row.margin_per_unit}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ── Vendor Ranking ── */
function GenericVendorRankingView() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [resultSearch, setResultSearch] = useState("");
  const [resultFilters, setResultFilters] = useState({});

  const search = async () => {
    if (!q.trim()) return;
    setLoading(true); setError(null); setSearched(true);
    try {
      const r = await faFetch(`/api/forecast-analytics/vendor-ranking?q=${encodeURIComponent(q.trim())}&limit=20`);
      setRows(r.data || []);
      setNote(r.note || "");
      setResultSearch(""); setResultFilters({});
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  };

  const visibleRows = filterProductRows(rows, resultSearch, resultFilters, VENDOR_RESULT_FILTERS);

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel p-5">
        <h4 className="text-sm font-bold text-slate-900">Vendor ranking</h4>
        <p className="mt-1 text-xs font-semibold text-indigo-600">Score: price 50% · MOQ 20% · your PO history 30%. Average fulfillment days are shown for review but are not yet part of the score.</p>
        <p className="mt-0.5 text-xs text-slate-500">Ranked by price, MOQ, and your own order/fulfillment history with each vendor — only vendors with an Approved relationship to you are shown.</p>
        <div className="mt-3 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} placeholder="Search product name or category…" className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm" />
          </div>
          <button onClick={search} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700">Search</button>
        </div>
      </div>

      {searched && (
        <>
        <ProductFilterPanel
          rows={rows} search={resultSearch} setSearch={setResultSearch} filters={resultFilters} setFilters={setResultFilters}
          fields={VENDOR_RESULT_FILTERS}
          title="Refine vendor results"
          description="The main search finds matching catalogue products. These filters narrow that result by approved vendor or catalogue category without changing the ranking score."
        />
        <div className="fa-panel overflow-hidden">
          {note && <p className="border-b border-slate-100 bg-amber-50 px-5 py-2.5 text-xs font-semibold text-amber-700">{note}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr>{["Vendor", "Item", "Category", "Price range", "MOQ", "Orders with you", "Avg fulfillment", "Score"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">Searching…</td></tr>
                  : visibleRows.length === 0 ? <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">{rows.length ? "No vendor results match these filters." : "No approved vendors match this search."}</td></tr>
                  : visibleRows.map((row) => (
                    <tr key={row.catalogue_item_id}>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-slate-800">{row.vendor_name}</p>
                        {row.vendor_email && <p className="text-xs text-slate-400">{row.vendor_email}</p>}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-800">{row.item_name}</td>
                      <td className="px-4 py-2.5">{row.category}</td>
                      <td className="px-4 py-2.5">₹{row.price_range_min}–₹{row.price_range_max}</td>
                      <td className="px-4 py-2.5">{row.moq}</td>
                      <td className="px-4 py-2.5">{row.po_count_with_you}</td>
                      <td className="px-4 py-2.5">{row.avg_fulfillment_days != null ? `${row.avg_fulfillment_days} days` : "—"}</td>
                      <td className="px-4 py-2.5 font-bold text-indigo-700">{row.score}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}
    </div>
  );
}

function CitimartVendorRankingView() {
  const [days, setDays] = useState(90);
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const result = await faFetch(`/api/forecast-analytics/vendor-ranking/citimart?days=${days}&limit=500`);
      setRows(result.data || []);
    } catch (e) { setRows([]); setError(e.message); }
    finally { setLoading(false); }
  }, [days]);

  useEffect(() => { load(); }, [load]);
  const visible = rows.filter((row) => !search.trim() || row.vendor_name.toLowerCase().includes(search.trim().toLowerCase()));
  const money = (value) => `₹${Math.round(value || 0).toLocaleString("en-IN")}`;

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel flex flex-wrap items-end justify-between gap-3 p-5">
        <div>
          <h4 className="text-sm font-bold text-slate-900">Citimart vendor sales ranking</h4>
          <p className="mt-1 text-xs text-slate-500">Ranked by full-price units sold from imported Day-wise Sales. Promotion units are shown separately and never improve rank.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-bold text-slate-500">Period
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 block rounded-lg border border-slate-200 px-2 py-2 text-sm">
              <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
              <option value={180}>Last 180 days</option><option value={365}>Last 365 days</option>
            </select>
          </label>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter vendor…" className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <button onClick={load} disabled={loading} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{loading ? "Loading…" : "Refresh"}</button>
        </div>
      </div>
      <div className="fa-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{["Rank", "Vendor", "Full-price qty", "Full-price sales", "Promo qty", "Promo share", "Items", "Designs", "Total sales"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">Loading vendor sales…</td></tr>
                : visible.length === 0 ? <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">No vendor sales found for this period.</td></tr>
                : visible.map((row) => <tr key={row.vendor_name}>
                  <td className="px-4 py-2.5 font-black text-indigo-700">#{row.rank}</td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{row.vendor_name}</td>
                  <td className="px-4 py-2.5 font-bold">{row.full_price_qty}</td>
                  <td className="px-4 py-2.5">{money(row.full_price_sales)}</td>
                  <td className="px-4 py-2.5 text-amber-700">{row.promo_qty}</td>
                  <td className="px-4 py-2.5 text-amber-700">{row.promo_share_pct}%</td>
                  <td className="px-4 py-2.5">{row.item_count}</td><td className="px-4 py-2.5">{row.design_count}</td>
                  <td className="px-4 py-2.5 font-semibold">{money(row.total_sales)}</td>
                </tr>)}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function VendorSalesRankingView() {
  const [days, setDays] = useState(90);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState({});
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError("");
      setData(await faFetch(`/api/forecast-analytics/raphaaa/vendor-sales-ranking?days=${days}&limit=10`));
    } catch (e) { setData(null); setError(e.message); }
    finally { setLoading(false); }
  }, [days]);
  useEffect(() => { load(); }, [load]);

  const pct = (v) => (v == null ? "—" : `${v.toFixed(1)}%`);
  const money = (v) => `₹${Math.round(v || 0).toLocaleString("en-IN")}`;

  const designRows = React.useMemo(() => (data?.groups || []).flatMap((g) =>
    g.vendors.flatMap((v) => v.designs.map((d) => ({
      department: g.department, section: g.section, vendor_name: v.vendor_name, design_no: d.design_no,
      full_price_qty: d.full_price_qty, full_price_net: d.full_price_net, promo_qty: d.promo_qty,
    })))
  ), [data]);
  const filterFields = React.useMemo(() => [
    ["department", "Department"], ["section", "Section"], ["vendor_name", "Vendor"], ["design_no", "Design"],
  ], []);
  const visibleRows = React.useMemo(
    () => filterProductRows(designRows, search, filters, filterFields),
    [designRows, search, filters, filterFields],
  );
  const visibleGroups = React.useMemo(() => {
    const groups = new Map();
    for (const r of visibleRows) {
      const gKey = `${r.department}|${r.section}`;
      if (!groups.has(gKey)) groups.set(gKey, { department: r.department, section: r.section, vendors: new Map() });
      const g = groups.get(gKey);
      if (!g.vendors.has(r.vendor_name)) g.vendors.set(r.vendor_name, { vendor_name: r.vendor_name, full_price_qty: 0, full_price_net: 0, promo_qty: 0, designs: [] });
      const v = g.vendors.get(r.vendor_name);
      v.full_price_qty += r.full_price_qty;
      v.full_price_net += r.full_price_net;
      v.promo_qty += r.promo_qty;
      v.designs.push({ design_no: r.design_no, full_price_qty: r.full_price_qty, full_price_net: r.full_price_net, promo_qty: r.promo_qty, promo_share_pct: r.full_price_qty + r.promo_qty > 0 ? (r.promo_qty / (r.full_price_qty + r.promo_qty)) * 100 : null });
    }
    return [...groups.values()].sort((a, b) => `${a.department}${a.section}`.localeCompare(`${b.department}${b.section}`)).map((g) => {
      const vendors = [...g.vendors.values()].sort((a, b) => b.full_price_qty - a.full_price_qty).map((v, i) => ({
        ...v, rank: i + 1,
        promo_share_pct: v.full_price_qty + v.promo_qty > 0 ? (v.promo_qty / (v.full_price_qty + v.promo_qty)) * 100 : null,
        designs: v.designs.sort((a, b) => b.full_price_qty - a.full_price_qty),
      }));
      return { department: g.department, section: g.section, vendors };
    });
  }, [visibleRows]);

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-slate-900">Vendor Sales Ranking</h2>
          <p className="mt-1 text-sm text-slate-500">Which vendor's designs sold most at full price, department by department and section by section. Promotion sales are shown beside the ranking and never counted toward it.</p>
        </div>
        <div className="flex items-end gap-2">
          <label className="text-xs font-bold text-slate-500">Period
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 block rounded-lg border border-slate-200 px-2 py-1.5 text-sm">
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
              <option value={180}>Last 180 days</option>
              <option value={365}>Last 365 days</option>
            </select>
          </label>
          <button onClick={load} disabled={loading} className="rounded-xl bg-violet-600 px-3.5 py-2 text-sm font-bold text-white shadow-sm hover:bg-violet-700 disabled:opacity-40">{loading ? "Loading…" : "Refresh"}</button>
        </div>
      </div>
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">{error}</p>}
      {data && designRows.length > 0 && (
        <ProductFilterPanel rows={designRows} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters} fields={filterFields} title="Vendor sales filters" description={`Showing ${visibleRows.length} of ${designRows.length} design rows. Ranks and promo shares recalculate from the filtered rows.`} />
      )}
      {data && designRows.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-400">No sales in this period.</p>}
      {data && designRows.length > 0 && visibleGroups.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-400">No rows match these filters.</p>}
      {visibleGroups.map((g) => (
        <div key={`${g.department}|${g.section}`} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-3 text-sm font-black text-violet-800">{g.department} <span className="text-slate-400">›</span> {g.section}</p>
          <table className="w-full text-sm">
            <thead><tr className="bg-gradient-to-r from-violet-100 to-fuchsia-100 text-left text-xs font-bold text-violet-800"><th className="px-2 py-1.5">#</th><th className="px-2">Vendor</th><th className="px-2 text-right">Full-price qty</th><th className="px-2 text-right">Full-price sales</th><th className="px-2 text-right">Promo qty</th><th className="px-2 text-right">Promo share</th></tr></thead>
            <tbody>
              {g.vendors.map((v) => {
                const key = `${g.department}|${g.section}|${v.vendor_name}`;
                return (
                  <React.Fragment key={key}>
                    <tr onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))} className="cursor-pointer border-t border-slate-100 hover:bg-violet-50/50">
                      <td className="px-2 py-1.5 font-black text-violet-700">{v.rank}</td>
                      <td className="px-2 font-semibold text-slate-800">{v.vendor_name} <span className="text-xs text-slate-400">{open[key] ? "▲" : "▼"}</span></td>
                      <td className="px-2 text-right font-bold">{v.full_price_qty}</td>
                      <td className="px-2 text-right">{money(v.full_price_net)}</td>
                      <td className="px-2 text-right text-amber-700">{v.promo_qty}</td>
                      <td className="px-2 text-right text-amber-700">{pct(v.promo_share_pct)}</td>
                    </tr>
                    {open[key] && v.designs.map((d) => (
                      <tr key={d.design_no} className="bg-slate-50/70 text-xs text-slate-600">
                        <td></td>
                        <td className="px-2 py-1 pl-6">Design {d.design_no}</td>
                        <td className="px-2 text-right">{d.full_price_qty}</td>
                        <td className="px-2 text-right">{money(d.full_price_net)}</td>
                        <td className="px-2 text-right">{d.promo_qty}</td>
                        <td className="px-2 text-right">{pct(d.promo_share_pct)}</td>
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

function VendorRankingView({ raphaaaMode = false, citimartMode = false }) {
  if (citimartMode) return <CitimartVendorRankingView />;
  return raphaaaMode ? <RaphaaaVendorRankingView /> : <GenericVendorRankingView />;
}

function RaphaaaVendorRankingView() {
  const [historyPeriods, setHistoryPeriods] = useState(2);
  const [periodMode, setPeriodMode] = useState("calendar_year");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const [metric, setMetric] = useState("net_sales");

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      setResult(await faFetch("/api/forecast-analytics/purchase-plan/raphaaa", {
        method: "POST",
        body: JSON.stringify({
          history_periods: historyPeriods,
          period_mode: periodMode,
          season_start_month: 10,
          season_end_month: 2,
        }),
      }));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [historyPeriods, periodMode]);

  useEffect(() => { load(); }, [load]);

  const filterFields = React.useMemo(() => [
    ...BASIC_PRODUCT_FILTERS, ["style", "Style"], ["product_type", "Type"],
    ["size", "Size"], ["promotion", "Promotion"], ["confidence", "Confidence"],
  ], []);
  const lines = React.useMemo(() => result?.lines || [], [result]);
  const visibleLines = React.useMemo(
    () => filterProductRows(lines, search, filters, filterFields),
    [lines, search, filters, filterFields],
  );
  const rankedVendors = React.useMemo(() => aggregateRaphaaaVendors(visibleLines)
    .sort((a, b) => Number(b[metric] || 0) - Number(a[metric] || 0)), [visibleLines, metric]);
  const chartRows = rankedVendors.slice(0, 10);
  const summary = React.useMemo(() => ({
    vendor_count: rankedVendors.length,
    net_sales: visibleLines.reduce((sum, row) => sum + Number(row.net_sales || 0), 0),
    units_sold: visibleLines.reduce((sum, row) => sum + Object.values(row.quantities_by_period || {}).reduce((total, value) => total + Number(value || 0), 0), 0),
    final_purchase_qty: visibleLines.reduce((sum, row) => sum + Number(row.final_purchase_qty || 0), 0),
  }), [rankedVendors, visibleLines]);
  const periods = result?.periods || [];
  const isMoneyMetric = ["gross_sales", "discount_amount", "net_sales", "estimated_purchase_amount"].includes(metric);

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h4 className="text-base font-black text-slate-900">Raphaaa vendor performance ranking</h4>
            <p className="mt-1 text-sm text-slate-600">Ranks suppliers from Raphaaa's actual product sales, returns, discounts, current stock and calculated repurchase need—not catalogue price or a hidden score.</p>
            <p className="mt-2 text-xs text-slate-500">How it's built: every filtered product line (same population as Purchase Plan) is grouped by its attributed vendor, and each vendor's units sold, gross/net sales, discount amount and recommended purchase quantity are summed straight from that real history — then vendors are sorted by whichever measure you pick above. There is no weighted composite score; changing the measure changes the ranking.</p>
            <p className="mt-2 text-xs text-slate-500">Vendor attribution uses the latest posted GRN first, then the Product Master supplier. Imported vendor names remain visible as unlinked evidence until they are connected to an approved RMS vendor.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">Comparison
              <select value={periodMode} onChange={(e) => setPeriodMode(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                <option value="calendar_year">Completed calendar years</option>
                <option value="seasonal_window">Winter seasons (Oct–Feb)</option>
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">Periods
              <select value={historyPeriods} onChange={(e) => setHistoryPeriods(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={14} />{loading ? "Ranking…" : "Recalculate"}</button>
          </div>
        </div>
        {result && <p className="mt-3 text-xs text-slate-500">Compared: {periods.map((period) => period.label).join(", ")} · Snapshot: {new Date(result.generated_at).toLocaleString("en-IN")} · {result.data_quality?.invoice_count || 0} sales/return documents reviewed.</p>}
      </div>

      <ProductFilterPanel rows={lines} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters} fields={filterFields} title="Vendor ranking filters" description="All cards, the chart, vendor table and product evidence use this same filtered product population." />

      {result && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Vendors represented" value={summary.vendor_count.toLocaleString("en-IN")} />
          <StatTile label="Units sold" value={summary.units_sold.toLocaleString("en-IN")} />
          <StatTile label="Historical net sales" value={formatMoney(summary.net_sales)} tone="emerald" />
          <StatTile label="Recommended repurchase" value={summary.final_purchase_qty.toLocaleString("en-IN")} tone="amber" />
        </div>

        <div className="fa-panel p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h4 className="text-sm font-black text-slate-900">Top vendors by selected measure</h4><p className="mt-1 text-xs text-slate-500">The bars start at zero and rank the top 10 suppliers; choose the operational measure you want to compare.</p></div>
            <select value={metric} onChange={(e) => setMetric(e.target.value)} className="rounded-lg border px-2.5 py-2 text-xs font-bold">
              <option value="net_sales">Net sales</option><option value="units_sold">Units sold</option><option value="gross_sales">Gross sales</option><option value="discount_amount">Discount amount</option><option value="final_purchase_qty">Recommended quantity</option><option value="estimated_purchase_amount">Estimated purchase amount</option>
            </select>
          </div>
          <div className="mt-4 h-[390px]">
            {chartRows.length ? <ResponsiveContainer width="100%" height="100%"><RechartsBarChart data={chartRows} layout="vertical" margin={{ top: 5, right: 24, left: 38, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" domain={[0, "auto"]} /><YAxis type="category" dataKey="vendor_name" width={145} tick={{ fontSize: 10 }} />
              <Tooltip formatter={(value) => [isMoneyMetric ? formatMoney(value) : Number(value).toLocaleString("en-IN"), metric.replaceAll("_", " ")]} />
              <Bar dataKey={metric} name={metric.replaceAll("_", " ")} fill="#7c3aed" radius={[0, 5, 5, 0]} />
            </RechartsBarChart></ResponsiveContainer> : <div className="flex h-full items-center justify-center text-sm text-slate-400">{loading ? "Calculating vendor rankings…" : "No vendor evidence matches this selection."}</div>}
          </div>
        </div>

        <div className="fa-panel overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4"><h4 className="text-sm font-black text-slate-900">Vendor ranking details</h4><p className="mt-1 text-xs text-slate-500">Rank is based only on the selected chart measure. Discount results are descriptive and do not prove that a promotion caused sales.</p></div>
          <div className="max-h-[480px] overflow-auto"><table className="min-w-[1380px] w-full text-xs">
            <thead className="sticky top-0 z-10"><tr>{["Rank", "Vendor", "Products", "Units sold", "Gross sales", "Discount", "Discount rate", "Net sales", "Repurchase qty", "Purchase amount", "Top product"].map((heading) => <th key={heading} className="whitespace-nowrap px-3 py-3 text-left font-black uppercase">{heading}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{rankedVendors.length ? rankedVendors.map((row, index) => <tr key={row.vendor_name}>
              <td className="px-3 py-3 text-sm font-black text-indigo-700">#{index + 1}</td>
              <td className="px-3 py-3"><span className="font-bold text-slate-900">{row.vendor_name}</span><span className={`mt-1 block text-[10px] font-bold ${row.unlinked_product_count ? "text-amber-600" : "text-emerald-600"}`}>{row.unlinked_product_count ? `${row.unlinked_product_count} product(s) imported / unlinked` : "Linked supplier evidence"}</span></td>
              <td className="px-3 py-3">{row.product_count}</td><td className="px-3 py-3">{row.units_sold.toLocaleString("en-IN")}</td><td className="px-3 py-3">{formatMoney(row.gross_sales)}</td><td className="px-3 py-3 text-rose-600">{formatMoney(row.discount_amount)}</td><td className="px-3 py-3">{row.discount_rate.toFixed(1)}%</td><td className="px-3 py-3 font-bold">{formatMoney(row.net_sales)}</td><td className="px-3 py-3 font-bold text-emerald-700">{row.final_purchase_qty.toLocaleString("en-IN")}</td><td className="px-3 py-3">{formatMoney(row.estimated_purchase_amount)}</td><td className="px-3 py-3">{row.top_product}<span className="block text-[10px] text-slate-400">{formatMoney(row.top_product_net_sales)} net sales</span></td>
            </tr>) : <tr><td colSpan={11} className="px-4 py-10 text-center text-slate-400">No vendor evidence matches the selected filters.</td></tr>}</tbody>
          </table></div>
        </div>

        <div className="fa-panel overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4"><h4 className="text-sm font-black text-slate-900">Product evidence behind the ranking</h4><p className="mt-1 text-xs text-slate-500">Use this table to verify which design, promotion, stock position and purchase recommendation contributed to each vendor total.</p></div>
          <div className="max-h-[480px] overflow-auto"><table className="min-w-[1450px] w-full text-xs">
            <thead className="sticky top-0 z-10"><tr>{["Vendor", "Product / hierarchy", "Promotion", "Units sold", "Gross", "Discount", "Net", "Current stock", "Final qty", "Evidence"].map((heading) => <th key={heading} className="whitespace-nowrap px-3 py-3 text-left font-black uppercase">{heading}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{visibleLines.length ? visibleLines.map((line) => <tr key={line.stock_identity || line.barcode}>
              <td className="px-3 py-3"><span className="font-bold">{line.vendor_name || "Vendor unavailable"}</span>{line.vendor_name && !line.vendor_linked && <span className="block text-[10px] font-bold text-amber-600">Imported / unlinked</span>}</td>
              <td className="px-3 py-3"><span className="font-bold text-slate-900">{line.name}</span><span className="block text-[10px] text-slate-400">{[line.division, line.section, line.department, line.design_no, line.brand, line.style, line.size].filter(Boolean).join(" / ")}</span></td>
              <td className="px-3 py-3">{line.promotion || "No promotion label"}</td><td className="px-3 py-3">{Object.values(line.quantities_by_period || {}).reduce((sum, value) => sum + Number(value || 0), 0).toLocaleString("en-IN")}</td><td className="px-3 py-3">{formatMoney(line.gross_sales)}</td><td className="px-3 py-3 text-rose-600">{formatMoney(line.discount_amount)}</td><td className="px-3 py-3 font-bold">{formatMoney(line.net_sales)}</td><td className="px-3 py-3">{Number(line.current_stock_qty || 0).toLocaleString("en-IN")}</td><td className="px-3 py-3 font-black text-emerald-700">{Number(line.final_purchase_qty || 0).toLocaleString("en-IN")}</td><td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-[10px] font-black ${line.confidence === "High" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{line.confidence}</span></td>
            </tr>) : <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">No products match the selected filters.</td></tr>}</tbody>
          </table></div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900"><p className="font-black">Data-quality check</p><p>{result.data_quality?.vendor_caveat}</p></div>
          <div className="fa-panel p-4 text-xs leading-5 text-slate-600"><p className="font-black text-slate-900">How to use it</p><p>1. Select comparable years or winter seasons. 2. Filter the product hierarchy. 3. Choose a ranking measure. 4. Verify the product evidence and unlinked suppliers. 5. Use the Purchase Plan tab for row-level quantities before Procurement creates a PO.</p></div>
        </div>
      </>}
    </div>
  );
}

/* ── Low Stock Alerts (automation output) ── */
function AlertsView({ raphaaaMode = false }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});

  const load = useCallback(() => {
    setLoading(true); setError(null);
    faFetch("/api/forecast-analytics/alerts")
      .then((r) => setRows(r.data || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const alertFields = React.useMemo(() => raphaaaMode ? [...ALERT_BASE_FILTERS, ...BASIC_PRODUCT_FILTERS] : ALERT_BASE_FILTERS, [raphaaaMode]);
  const visibleRows = filterProductRows(rows, search, filters, alertFields);

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h4 className="text-sm font-bold text-slate-900">Low stock alerts</h4>
          <p className="mt-0.5 text-xs text-slate-500">Current on-hand stock vs. average daily sales. Recomputed once a day by the automation run, not live on page load.</p>
        </div>
        <button onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><RefreshCw size={13} /> Refresh</button>
      </div>

      <ProductFilterPanel
        rows={rows} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters}
        fields={alertFields}
        title="Alert filters"
        description="Filter by location and severity. Raphaaa can also narrow alerts using the imported product hierarchy and supplier. Refresh reloads the saved daily calculation."
      />

      <div className="fa-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{["Item", "SKU", "Location", "Stock on hand", "Weekly avg sold", "Days remaining", "Severity"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Loading…</td></tr>
                : rows.length === 0 ? <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">No low-stock items right now — nothing is projected to run out within 14 days.</td></tr>
                : visibleRows.length === 0 ? <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">No alerts match the selected filters.</td></tr>
                : visibleRows.map((row) => (
                  <tr key={`${row.store_id || "hq"}-${row.barcode}`}>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{row.name || row.barcode}{raphaaaMode && <><span className="mt-0.5 block text-[10px] font-normal text-slate-400">{[row.section, row.department, row.design_no, row.brand, row.size].filter(Boolean).join(" / ")}</span>{row.vendor_name && <span className="block text-[10px] font-semibold text-blue-600">Supplier: {row.vendor_name}</span>}</>}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{row.sku}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-slate-500">{row.store_name || "HQ / Central"}</td>
                    <td className="px-4 py-2.5">{row.stock_qty}</td>
                    <td className="px-4 py-2.5">{row.avg_weekly_qty}</td>
                    <td className="px-4 py-2.5 font-bold">{row.days_remaining} days</td>
                    <td className="px-4 py-2.5"><span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${SEVERITY_STYLE[row.severity] || SEVERITY_STYLE.warning}`}>{row.severity}</span></td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ── Store Stock Value (same recorded-on-hand data as HQ Admin's
   Store-wise Inventory, surfaced here so Forecast & Analytics users don't
   need separate HQ Admin access to see it) ── */
function StoreStockValueView() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true); setError(null);
    faFetch("/stock-allocation/store-summary")
      .then((r) => setRows(r.data || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const totalQty = rows.reduce((sum, r) => sum + Number(r.total_qty || 0), 0);
  const totalValue = rows.reduce((sum, r) => sum + Number(r.total_value || 0), 0);

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h4 className="text-sm font-bold text-slate-900">Store-wise stock value</h4>
          <p className="mt-0.5 text-xs text-slate-500">Central plus every store/branch's recorded on-hand quantity and stock value, side by side. Same figures as HQ Admin's Store-wise Inventory.</p>
        </div>
        <button onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><RefreshCw size={13} /> Refresh</button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <StatTile label="Total quantity" value={totalQty.toLocaleString("en-IN")} />
        <StatTile label="Total stock value" value={formatMoney(totalValue)} tone="emerald" />
      </div>

      <div className="fa-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{["Location", "Items in stock", "Total qty", "Stock value"].map((h) => <th key={h} className={`whitespace-nowrap px-4 py-2.5 font-bold uppercase ${h === "Location" ? "text-left" : "text-right"}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">Loading…</td></tr>
                : rows.length === 0 ? <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">No stores found.</td></tr>
                : rows.map((r) => (
                  <tr key={r.store_id || "central"}>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{r.store_name}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{Number(r.item_count || 0).toLocaleString("en-IN")}</td>
                    <td className="px-4 py-2.5 text-right font-mono">{Number(r.total_qty || 0).toLocaleString("en-IN")}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-600">{formatMoney(r.total_value)}</td>
                  </tr>
                ))}
            </tbody>
            {rows.length > 0 && <tfoot><tr className="border-t-2 border-slate-200 bg-slate-50">
              <td className="px-4 py-2.5 font-bold text-slate-900">All locations</td>
              <td className="px-4 py-2.5" />
              <td className="px-4 py-2.5 text-right font-mono font-bold">{totalQty.toLocaleString("en-IN")}</td>
              <td className="px-4 py-2.5 text-right font-mono font-bold">{formatMoney(totalValue)}</td>
            </tr></tfoot>}
          </table>
        </div>
      </div>
    </div>
  );
}

/* ── Purchase Plan ── */
function GenericPurchasePlanView({ raphaaaMode = false }) {
  const [budget, setBudget] = useState("");
  const [lookbackDays, setLookbackDays] = useState(90);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState(null);
  const [draftLoading, setDraftLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const [downloading, setDownloading] = useState("");

  useEffect(() => {
    faFetch("/api/forecast-analytics/restock-draft")
      .then((r) => setDraft(r))
      .catch(() => {})
      .finally(() => setDraftLoading(false));
  }, []);

  const build = async () => {
    const budgetNum = Number(budget);
    if (!budgetNum || budgetNum <= 0) { setError("Enter a budget greater than 0."); return; }
    setLoading(true); setError(null);
    try {
      const r = await faFetch("/api/forecast-analytics/purchase-plan", {
        method: "POST",
        body: JSON.stringify({ budget_inr: budgetNum, lookback_days: lookbackDays }),
      });
      setPlan(r);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  };

  const downloadPlan = async (format) => {
    const budgetNum = Number(budget);
    if (!budgetNum || budgetNum <= 0) { setError("Enter a budget greater than 0."); return; }
    setDownloading(format); setError(null);
    try {
      await faDownload(
        `/api/forecast-analytics/purchase-plan/download?budget_inr=${budgetNum}&lookback_days=${lookbackDays}&format=${format}`,
        `purchase-plan.${format}`,
      );
    } catch (e) { setError(e.message); } finally { setDownloading(""); }
  };

  const planFields = React.useMemo(() => raphaaaMode ? [...PLAN_BASE_FILTERS, ...BASIC_PRODUCT_FILTERS] : PLAN_BASE_FILTERS, [raphaaaMode]);
  const filterSourceRows = [...(draft?.lines || []), ...(plan?.lines || [])];
  const visibleDraftLines = filterProductRows(draft?.lines || [], search, filters, planFields);
  const visiblePlanLines = filterProductRows(plan?.lines || [], search, filters, planFields);

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />

      {!raphaaaMode && (
        <details className="overflow-hidden rounded-2xl border border-indigo-100 bg-indigo-50/60">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3">
            <span className="text-sm font-black text-indigo-900">What a proper Purchase Plan actually needs</span>
            <span className="rounded-full border border-indigo-200 bg-white px-3 py-1 text-[11px] font-bold text-indigo-700">Show</span>
          </summary>
          <div className="space-y-3 border-t border-indigo-100 px-5 py-4 text-xs leading-5 text-indigo-950">
            <p>This plan is built from two things, both uploaded in <b>Citimart Data Hub</b> — not all three cards there matter equally:</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-emerald-200 bg-white p-3">
                <p className="font-black text-emerald-700">✓ Required</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li><b>Day-wise sales</b> — this is the only source of demand signal (weekly velocity, trend, next-period forecast). No sales import, no plan.</li>
                  <li><b>Stock snapshot, reviewed and synced to live</b> — tells the plan what's already on hand, so it nets that off before recommending a buy quantity. An unsynced batch means every item looks fully needed.</li>
                  <li><b>Cost price on the Product Master</b> — created automatically from the Stock batch ("Create missing products"). A barcode with no cost price is silently skipped — it can't be ranked by ROI without one.</li>
                </ul>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <p className="font-black text-slate-600">Not required for this plan</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li><b>Purchase / GRC import</b> — this is receiving/analytics history only. It never feeds the purchase-plan calculation; it's used separately for vendor lead-time scoring in Vendor Ranking.</li>
                </ul>
              </div>
            </div>
            <p className="text-indigo-700">Bottom line: upload Day-wise sales regularly, and make sure your latest Stock batch is actually <b>synced</b> (not just staged) before trusting the quantities below.</p>
          </div>
        </details>
      )}

      <ProductFilterPanel
        rows={filterSourceRows} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters}
        fields={planFields}
        title="Purchase recommendation filters"
        description="Use these filters to review particular products, trends or Raphaaa hierarchy groups. They change only the displayed rows; build the budget plan again whenever you change the budget or lookback."
      />

      {!draftLoading && draft?.line_count > 0 && (
        <div className="fa-panel overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <h4 className="text-sm font-bold text-slate-900">Automated restock draft</h4>
            <p className="mt-0.5 text-xs text-slate-500">
              Every item worth restocking, ranked by ROI, with no budget applied — generated by the daily automation run
              {draft.generated_at ? ` on ${new Date(draft.generated_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}.
              This is a starting point to review, not an order — set a budget below to turn it into an actual plan.
            </p>
          </div>
          <div className="max-h-72 overflow-y-auto overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr>{["Item", "SKU", "Suggested qty", "Line cost", "ROI", "Trend"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {visibleDraftLines.length === 0 ? <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No draft lines match the selected filters.</td></tr> : visibleDraftLines.map((line) => (
                  <tr key={line.barcode}>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{line.name || line.barcode}{raphaaaMode && <><span className="mt-0.5 block text-[10px] font-normal text-slate-400">{[line.section, line.department, line.design_no, line.brand, line.size].filter(Boolean).join(" / ")}</span>{line.vendor_name && <span className="block text-[10px] font-semibold text-blue-600">Supplier: {line.vendor_name}</span>}</>}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{line.sku}</td>
                    <td className="px-4 py-2.5">{line.recommended_qty}</td>
                    <td className="px-4 py-2.5">₹{line.line_cost}</td>
                    <td className="px-4 py-2.5">{(line.roi * 100).toFixed(0)}%</td>
                    <td className="px-4 py-2.5"><TrendBadge trend={line.trend} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="fa-panel p-5">
        <h4 className="text-sm font-bold text-slate-900">Budget-constrained purchase plan</h4>
        <p className="mt-0.5 text-xs text-slate-500">Ranks items by expected ROI (margin × forecasted demand) and fills your budget with the most profitable, fastest-moving items first.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-500">Budget (₹)</label>
            <input type="number" min="1" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="e.g. 50000" className="mt-1 w-40 rounded-lg border px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500">Lookback</label>
            <select value={lookbackDays} onChange={(e) => setLookbackDays(Number(e.target.value))} className="mt-1 rounded-lg border px-2.5 py-2 text-sm">
              {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d} days</option>)}
            </select>
          </div>
          <button onClick={build} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">
            <ShoppingCart size={15} /> {loading ? "Building…" : "Build plan"}
          </button>
        </div>
      </div>

      {plan && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid flex-1 gap-4 sm:grid-cols-3">
              {[
                ["Budget", `₹${plan.budget_inr.toLocaleString("en-IN")}`],
                ["Allocated", `₹${plan.allocated_total.toLocaleString("en-IN")}`],
                ["Remaining", `₹${plan.remaining_budget.toLocaleString("en-IN")}`],
              ].map(([label, value]) => (
                <div key={label} className="fa-stat-card p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</p>
                  <p className="mt-1 text-xl font-black text-slate-900">{value}</p>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={() => downloadPlan("xlsx")} disabled={!!downloading} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                <Download size={14} /> {downloading === "xlsx" ? "Preparing…" : "Excel"}
              </button>
              <button onClick={() => downloadPlan("pdf")} disabled={!!downloading} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                <Download size={14} /> {downloading === "pdf" ? "Preparing…" : "PDF"}
              </button>
            </div>
          </div>
          <div className="fa-panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr>{["Item", "Vendor to contact", "SKU", "Qty", "Unit cost", "Line cost", "Expected profit", "ROI", "Trend"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {plan.lines.length === 0 ? <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">Budget too small for any forecasted item, or no demand history yet.</td></tr>
                    : visiblePlanLines.length === 0 ? <tr><td colSpan={9} className="px-4 py-8 text-center text-slate-400">No purchase-plan lines match the selected filters.</td></tr>
                    : visiblePlanLines.map((line) => (
                      <tr key={line.barcode}>
                        <td className="px-4 py-2.5 font-semibold text-slate-800">{line.name || line.barcode}{line.partial && <span className="ml-1.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">partial</span>}{raphaaaMode && <><span className="mt-0.5 block text-[10px] font-normal text-slate-400">{[line.section, line.department, line.design_no, line.brand, line.size].filter(Boolean).join(" / ")}</span></>}</td>
                        <td className="px-4 py-2.5">
                          <span className="block text-xs font-bold text-slate-700">{line.vendor_name || "—"}</span>
                          {line.vendor_contact_on_file ? (
                            <span className="mt-0.5 block text-[10px] text-slate-500">{line.vendor_phone || line.vendor_contact_name || line.vendor_email || ""}</span>
                          ) : (
                            <span className="mt-0.5 block text-[10px] font-semibold text-rose-500">No contact on file</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs">{line.sku}</td>
                        <td className="px-4 py-2.5">{line.recommended_qty}</td>
                        <td className="px-4 py-2.5">₹{line.unit_cost}</td>
                        <td className="px-4 py-2.5">₹{line.line_cost}</td>
                        <td className="px-4 py-2.5 font-semibold text-emerald-700">₹{line.expected_profit}</td>
                        <td className="px-4 py-2.5">{(line.roi * 100).toFixed(0)}%</td>
                        <td className="px-4 py-2.5"><TrendBadge trend={line.trend} /></td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ── Data Import (Raphaa pilot only) ── */
function RaphaaaPurchasePlanView() {
  const [historyPeriods, setHistoryPeriods] = useState(2);
  const [periodMode, setPeriodMode] = useState("calendar_year");
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const [vendorMetric, setVendorMetric] = useState("net_sales");

  const build = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const result = await faFetch("/api/forecast-analytics/purchase-plan/raphaaa", {
        method: "POST",
        body: JSON.stringify({
          history_periods: historyPeriods,
          period_mode: periodMode,
          season_start_month: 10,
          season_end_month: 2,
        }),
      });
      setPlan(result);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [historyPeriods, periodMode]);

  useEffect(() => { build(); }, [build]);

  const filterFields = React.useMemo(() => [
    ...BASIC_PRODUCT_FILTERS, ["style", "Style"], ["product_type", "Type"],
    ["size", "Size"], ["promotion", "Promotion"], ["confidence", "Confidence"],
  ], []);
  const lines = React.useMemo(() => plan?.lines || [], [plan]);
  const visibleLines = React.useMemo(
    () => filterProductRows(lines, search, filters, filterFields),
    [lines, search, filters, filterFields],
  );
  const periods = plan?.periods || [];
  const summary = React.useMemo(() => ({
    recommended_products: visibleLines.filter((line) => Number(line.final_purchase_qty) > 0).length,
    final_purchase_qty: visibleLines.reduce((sum, line) => sum + Number(line.final_purchase_qty || 0), 0),
    estimated_purchase_amount: visibleLines.reduce((sum, line) => sum + Number(line.estimated_purchase_amount || 0), 0),
    historical_net_sales: visibleLines.reduce((sum, line) => sum + Number(line.net_sales || 0), 0),
    aged_product_count: visibleLines.filter((line) => Number(line.aged_stock_qty) > 0).length,
    aged_stock_qty: visibleLines.reduce((sum, line) => sum + Number(line.aged_stock_qty || 0), 0),
    limited_history_count: visibleLines.filter((line) => line.confidence === "Limited history").length,
  }), [visibleLines]);
  const productChart = React.useMemo(() => visibleLines
    .filter((line) => Number(line.historical_peak_qty) > 0 || Number(line.final_purchase_qty) > 0)
    .slice().sort((a, b) => Number(b.final_purchase_qty) - Number(a.final_purchase_qty))
    .slice(0, 12)
    .map((line) => ({
      label: line.design_no || line.name || line.barcode,
      ...line.quantities_by_period,
      "Final purchase": line.final_purchase_qty,
    })), [visibleLines]);
  const vendorRows = React.useMemo(() => aggregatePlanVendors(visibleLines)
    .sort((a, b) => Number(b[vendorMetric]) - Number(a[vendorMetric])).slice(0, 10), [visibleLines, vendorMetric]);
  const visibleBarcodes = React.useMemo(() => new Set(visibleLines.map((line) => line.barcode)), [visibleLines]);
  const [promoFilter, setPromoFilter] = useState({ promotion: "", promotion_type: "" });
  const promoOptions = React.useMemo(() => {
    const all = plan?.promotion_performance || [];
    return {
      promotion: [...new Set(all.map((row) => row.promotion).filter(Boolean))].sort(),
      promotion_type: [...new Set(all.map((row) => row.promotion_type).filter(Boolean))].sort(),
    };
  }, [plan]);
  const promotionRows = React.useMemo(() => (plan?.promotion_performance || [])
    .filter((row) => visibleBarcodes.has(row.barcode))
    .filter((row) => !promoFilter.promotion || row.promotion === promoFilter.promotion)
    .filter((row) => !promoFilter.promotion_type || row.promotion_type === promoFilter.promotion_type)
    .slice(0, 20), [plan, visibleBarcodes, promoFilter]);

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h4 className="text-base font-black text-slate-900">Raphaaa purchase policy</h4>
            <p className="mt-1 text-sm text-slate-600">Compare completed periods, take the largest product sales quantity, add 18%, then deduct 50% of today’s recorded central and store stock.</p>
            <p className="mt-2 rounded-lg bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800">PQ = ceil(largest period sales × 1.18). Final quantity = max(0, ceil(PQ − current stock × 0.50)). This is a recommendation only; it does not create a PO or change stock.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">Comparison
              <select value={periodMode} onChange={(e) => setPeriodMode(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                <option value="calendar_year">Completed calendar years</option>
                <option value="seasonal_window">Winter seasons (Oct–Feb)</option>
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">Periods
              <select value={historyPeriods} onChange={(e) => setHistoryPeriods(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button onClick={build} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={14} />{loading ? "Calculating…" : "Recalculate"}</button>
          </div>
        </div>
        {plan && <p className="mt-3 text-xs text-slate-500">Compared: {periods.map((period) => period.label).join(", ")} · Stock snapshot: {new Date(plan.generated_at).toLocaleString("en-IN")} · {plan.data_quality?.invoice_count || 0} sales/return documents reviewed.</p>}
      </div>

      <ProductFilterPanel rows={lines} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters} fields={filterFields} title="Purchase-plan filters" description="All cards, charts, tables and the CSV export below use this same filtered product population." />

      {plan && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Products to repurchase" value={summary.recommended_products.toLocaleString("en-IN")} tone="emerald" />
          <StatTile label="Final purchase quantity" value={summary.final_purchase_qty.toLocaleString("en-IN")} />
          <StatTile label="Estimated purchase amount" value={formatMoney(summary.estimated_purchase_amount)} tone="amber" />
          <StatTile label="Historical net sales" value={formatMoney(summary.historical_net_sales)} />
        </div>

        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm leading-6 text-indigo-900">
          <p className="font-black">In plain words</p>
          <p className="mt-1">
            Comparing {periods.map((p) => p.label).join(" vs ")}, RMS suggests buying about{" "}
            <b>{summary.final_purchase_qty.toLocaleString("en-IN")} units</b> across{" "}
            <b>{summary.recommended_products.toLocaleString("en-IN")} products</b>, costing roughly{" "}
            <b>{formatMoney(summary.estimated_purchase_amount)}</b>. This already accounts for your best-selling
            season plus a safety margin, minus half of the fresh stock you're currently sitting on.
            {summary.aged_product_count > 0 ? (
              <> Separately, <b>{summary.aged_product_count} product{summary.aged_product_count === 1 ? "" : "s"}</b>{" "}
                (<b>{summary.aged_stock_qty.toLocaleString("en-IN")} units</b>) are old stock that didn't get any credit toward
                lowering this number — see "Ageing — stock to clear out" below for what to discount or clear instead.</>
            ) : " None of your current stock is old enough to be treated as ageing."}
            {summary.limited_history_count > 0 && <> {summary.limited_history_count} of these products only have one period of real sales, so treat their numbers as a rough guide, not a firm figure.</>}
            {" "}Nothing here is ordered automatically — a person still reviews this and creates the actual PO in Procurement.
          </p>
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900">
            <p className="font-black">Stock basis</p>
            <p>{plan.data_quality?.stock_basis}. {plan.data_quality?.stock_caveat}</p>
          </div>
          <div className={`rounded-xl border p-4 text-xs leading-5 ${plan.data_quality?.promotion_name_available ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-sky-200 bg-sky-50 text-sky-900"}`}>
            <p className="font-black">Promotion evidence</p>
            <p>{plan.data_quality?.promotion_name_available ? `${plan.data_quality.named_promotion_lines} sales lines contain a promotion name.` : "Existing sales contain discount amounts but no reliable promotion names. They are shown as ‘Unlabelled discount / offer’; the system does not invent campaign names or claim causal uplift."}</p>
          </div>
        </div>

        <div className="grid gap-5 xl:grid-cols-2">
          <div className="fa-panel p-5">
            <h4 className="text-sm font-black text-slate-900">Product performance and proposed quantity</h4>
            <p className="mt-1 text-xs text-slate-500">Top 12 filtered products by final purchase quantity. Bars start at zero and compare like-for-like completed periods.</p>
            <div className="mt-4 h-[360px]">
              {productChart.length ? <ResponsiveContainer width="100%" height="100%">
                <RechartsBarChart data={productChart} layout="vertical" margin={{ top: 5, right: 18, left: 24, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} />
                  <YAxis type="category" dataKey="label" width={110} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(value) => [Number(value).toLocaleString("en-IN"), "Quantity"]} />
                  <Legend />
                  {periods.map((period, index) => <Bar key={period.key} dataKey={period.key} name={`${period.label} sold`} fill={["#94a3b8", "#6366f1", "#0ea5e9", "#14b8a6", "#a855f7", "#f59e0b"][index % 6]} radius={[0, 3, 3, 0]} />)}
                  <Bar dataKey="Final purchase" fill="#10b981" radius={[0, 3, 3, 0]} />
                </RechartsBarChart>
              </ResponsiveContainer> : <div className="flex h-full items-center justify-center text-sm text-slate-400">No products match this selection.</div>}
            </div>
          </div>

          <div className="fa-panel p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h4 className="text-sm font-black text-slate-900">Vendor performance</h4><p className="mt-1 text-xs text-slate-500">Performance of products attributed to each supplier; choose the decision measure.</p></div>
              <select value={vendorMetric} onChange={(e) => setVendorMetric(e.target.value)} className="rounded-lg border px-2.5 py-1.5 text-xs font-bold">
                <option value="net_sales">Net sales</option><option value="units_sold">Units sold</option><option value="discount_amount">Discount amount</option><option value="final_purchase_qty">Purchase quantity</option><option value="estimated_purchase_amount">Purchase amount</option>
              </select>
            </div>
            <div className="mt-4 h-[360px]">
              {vendorRows.length ? <ResponsiveContainer width="100%" height="100%">
                <RechartsBarChart data={vendorRows} layout="vertical" margin={{ top: 5, right: 18, left: 30, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" />
                  <YAxis type="category" dataKey="vendor_name" width={120} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(value) => [vendorMetric.includes("sales") || vendorMetric.includes("amount") ? formatMoney(value) : Number(value).toLocaleString("en-IN"), vendorMetric.replaceAll("_", " ")]} />
                  <Bar dataKey={vendorMetric} name={vendorMetric.replaceAll("_", " ")} fill="#7c3aed" radius={[0, 4, 4, 0]} />
                </RechartsBarChart>
              </ResponsiveContainer> : <div className="flex h-full items-center justify-center text-sm text-slate-400">No vendor evidence matches this selection.</div>}
            </div>
            <p className="mt-2 text-[11px] leading-4 text-slate-500">{plan.data_quality?.vendor_caveat}</p>
          </div>
        </div>
      </>}

      {plan && <div className="fa-panel overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div><h4 className="text-sm font-black text-slate-900">Auditable purchase quantities</h4><p className="mt-1 text-xs text-slate-500">Exact inputs, assumptions and amounts for each filtered SKU. Zero recommendations remain visible for review.</p></div>
          <button type="button" onClick={() => downloadPurchasePlan(visibleLines, periods)} disabled={!visibleLines.length} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 disabled:opacity-50"><Download size={14} />Export filtered CSV</button>
        </div>
        <div className="max-h-[560px] overflow-auto">
          <table className="min-w-[1900px] w-full text-xs">
            <thead className="sticky top-0 z-10"><tr>
              {["Product / hierarchy", "Vendor", ...periods.map((p) => `${p.label} sold`), "Peak", "PQ +18%", "Current stock", "50% stock", "Final qty", "Unit cost", "Purchase amount", "Gross sales", "Discount", "Net sales", "Promotion", "Evidence"].map((heading) => <th key={heading} className="whitespace-nowrap px-3 py-3 text-left font-black uppercase">{heading}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {!visibleLines.length ? <tr><td colSpan={16 + periods.length} className="px-4 py-10 text-center text-slate-400">{loading ? "Calculating the plan…" : "No historical products match the selected filters."}</td></tr> : visibleLines.map((line) => <tr key={line.stock_identity || line.barcode}>
                <td className="px-3 py-3"><p className="max-w-[230px] font-bold text-slate-900">{line.name}</p><p className="mt-0.5 text-[10px] text-slate-500">{[line.division, line.section, line.department, line.design_no, line.brand, line.style, line.size].filter(Boolean).join(" / ")}</p><p className="mt-0.5 font-mono text-[10px] text-slate-400">{line.sku || line.barcode}</p></td>
                <td className="px-3 py-3"><span className="font-semibold">{line.vendor_name || "Unavailable"}</span>{line.vendor_name && !line.vendor_linked && <span className="mt-1 block text-[10px] font-bold text-amber-600">Imported / unlinked</span>}</td>
                {periods.map((period) => <td key={period.key} className="px-3 py-3">{Number(line.quantities_by_period?.[period.key] || 0).toLocaleString("en-IN")}</td>)}
                <td className="px-3 py-3 font-bold">{line.historical_peak_qty}</td>
                <td className="px-3 py-3 font-bold text-indigo-700">{line.purchase_qty_before_stock}</td>
                <td className="px-3 py-3">{line.current_stock_qty}{line.aged_stock_qty > 0 && <span className="mt-0.5 block text-[10px] font-bold text-amber-600">Fresh {line.fresh_stock_qty} · Aged {line.aged_stock_qty}{line.aged_avg_months != null && ` (~${Math.round(line.aged_avg_months)} mo)`}</span>}</td>
                <td className="px-3 py-3">{line.stock_credit_qty}{line.aged_stock_qty > 0 && <span className="mt-0.5 block text-[10px] text-slate-400">Aged stock not credited</span>}</td>
                <td className="px-3 py-3 text-sm font-black text-emerald-700">{line.final_purchase_qty}</td>
                <td className="px-3 py-3">{line.unit_cost ? formatMoney(line.unit_cost) : "Unavailable"}<span className="block text-[10px] text-slate-400">{line.cost_source}{line.cost_reference ? ` · ${line.cost_reference}` : ""}</span></td>
                <td className="px-3 py-3 font-bold">{formatMoney(line.estimated_purchase_amount)}</td>
                <td className="px-3 py-3">{formatMoney(line.gross_sales)}</td>
                <td className="px-3 py-3 text-rose-600">{formatMoney(line.discount_amount)}</td>
                <td className="px-3 py-3 font-bold">{formatMoney(line.net_sales)}</td>
                <td className="max-w-[180px] px-3 py-3">{line.promotion}</td>
                <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-[10px] font-black ${line.confidence === "High" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{line.confidence}</span><span className="mt-1 block text-[10px] text-slate-400">{line.periods_with_sales}/{periods.length} periods with sales</span></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>}

      {plan && <div className="grid gap-5 xl:grid-cols-[1.35fr_.65fr]">
        <div className="fa-panel overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="text-sm font-black text-slate-900">Promotion and discount evidence</h4>
                <p className="mt-1 text-xs text-slate-500">Actual gross, discount and net amounts by product/promotion label. This is descriptive performance, not proof that a promotion caused the sale.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select value={promoFilter.promotion} onChange={(e) => setPromoFilter((f) => ({ ...f, promotion: e.target.value }))} className="rounded-lg border px-2.5 py-1.5 text-xs font-bold">
                  <option value="">All promotions</option>
                  {promoOptions.promotion.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
                <select value={promoFilter.promotion_type} onChange={(e) => setPromoFilter((f) => ({ ...f, promotion_type: e.target.value }))} className="rounded-lg border px-2.5 py-1.5 text-xs font-bold capitalize">
                  <option value="">All types</option>
                  {promoOptions.promotion_type.map((value) => <option key={value} value={value} className="capitalize">{value}</option>)}
                </select>
              </div>
            </div>
          </div>
          <div className="max-h-80 overflow-auto"><table className="min-w-[940px] w-full text-xs"><thead><tr>{["Promotion", "Type", "Product", "Vendor", "Qty", "Gross", "Discount", "Net"].map((heading) => <th key={heading} className="px-4 py-3 text-left font-black uppercase">{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{promotionRows.length ? promotionRows.map((row, index) => <tr key={`${row.barcode}-${row.promotion}-${row.promotion_type}-${index}`}><td className="px-4 py-3 font-bold">{row.promotion}</td><td className="px-4 py-3 capitalize">{row.promotion_type}</td><td className="px-4 py-3">{row.name}{row.design_no && <span className="block text-[10px] text-slate-400">Design {row.design_no}</span>}</td><td className="px-4 py-3">{row.vendor_name}</td><td className="px-4 py-3">{row.qty}</td><td className="px-4 py-3">{formatMoney(row.gross_sales)}</td><td className="px-4 py-3 text-rose-600">{formatMoney(row.discount_amount)}</td><td className="px-4 py-3 font-bold">{formatMoney(row.net_sales)}</td></tr>) : <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">No promotion evidence matches this selection.</td></tr>}</tbody></table></div>
        </div>
        <div className="fa-panel p-5">
          <h4 className="text-sm font-black text-slate-900">How to use this plan</h4>
          <ol className="mt-3 space-y-3 text-xs leading-5 text-slate-600">
            <li><b>1.</b> Choose full years or comparable winter seasons and at least two periods.</li>
            <li><b>2.</b> Filter Division → Section → Department → Design No. → size/vendor.</li>
            <li><b>3.</b> Review the peak quantity, 18% PQ, current stock and final quantity row by row.</li>
            <li><b>4.</b> Resolve “Limited history”, unavailable costs and unlinked vendors before ordering.</li>
            <li><b>5.</b> Export the filtered CSV and use approved quantities to prepare a PO in Procurement.</li>
          </ol>
          <div className="mt-4 rounded-xl bg-slate-50 p-3 text-[11px] leading-5 text-slate-500"><b>What happens next:</b> this screen does not bypass vendor approval, PO, GRC or GRN. After review, Procurement creates the PO; received goods continue through the existing GRC → GRN → inventory flow.</div>
        </div>
      </div>}

      {plan && plan.ageing_clearance?.length > 0 && <div className="fa-panel overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h4 className="text-sm font-black text-slate-900">Ageing — stock to clear out</h4>
            <p className="mt-1 text-xs text-slate-500">Stock older than {plan.policy?.fresh_max_months ?? 2} months (by CATEGORY6/Ageing). It no longer reduces how much you buy fresh — it's shown here instead so it can be discounted or otherwise cleared.</p>
          </div>
          <button type="button" onClick={() => downloadAgeingClearance(plan.ageing_clearance)} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><Download size={14} />Export CSV</button>
        </div>
        <div className="max-h-80 overflow-auto">
          <table className="min-w-[700px] w-full text-xs">
            <thead><tr>{["Product", "Vendor", "Fresh stock", "Aged stock", "Age"].map((heading) => <th key={heading} className="px-4 py-3 text-left font-black uppercase">{heading}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {plan.ageing_clearance.map((row) => (
                <tr key={row.barcode}>
                  <td className="px-4 py-3 font-bold">{row.name}{row.design_no && <span className="block text-[10px] font-normal text-slate-400">Design {row.design_no}</span>}</td>
                  <td className="px-4 py-3">{row.vendor_name || "Unavailable"}</td>
                  <td className="px-4 py-3">{row.fresh_stock_qty}</td>
                  <td className="px-4 py-3 font-black text-amber-700">{row.aged_stock_qty}</td>
                  <td className="px-4 py-3">{row.aged_avg_months != null ? `~${Math.round(row.aged_avg_months)} mo` : "Unavailable"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>}
    </div>
  );
}

const DESIGN_ACTION_STYLE = {
  stitch_and_buy: { label: "Stitch + Buy", cls: "bg-violet-50 text-violet-700 border-violet-200" },
  stitch: { label: "Stitch", cls: "bg-teal-50 text-teal-700 border-teal-200" },
  buy: { label: "Buy / Make", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  clear: { label: "Clear out", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  hold: { label: "Hold", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  watch: { label: "Watch", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  none: { label: "No action", cls: "bg-slate-100 text-slate-500 border-slate-200" },
};
const DESIGN_PERFORMANCE_FILTERS = [...BASIC_PRODUCT_FILTERS, ["action_label", "Action"], ["tech_pack_label", "Tech pack"]];
const TECH_PACK_STYLE = {
  Released: "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Not released": "bg-amber-50 text-amber-700 border-amber-200",
  Missing: "bg-slate-100 text-slate-500 border-slate-200",
};

// Fabric Consume in the source file can be in KG or MTR (or mixed across
// designs) — never blindly summed across units. This renders a {unit: total}
// map as "120.5 KG · 340 MTR", or a fallback when there's nothing to show.
function formatUnitTotals(byUnit, emptyLabel = "None") {
  const entries = Object.entries(byUnit || {}).filter(([, value]) => Number(value) > 0);
  if (!entries.length) return emptyLabel;
  return entries.map(([unit, value]) => `${Number(value).toLocaleString("en-IN")} ${unit}`).join(" · ");
}

function downloadDesignPerformance(rows, years, hasRange) {
  const headers = ["Design No.", "Product", "Division", "Section", "Department", "Vendor",
    ...years.map((y) => `${y} qty`), ...years.map((y) => `${y} net`),
    "Trend", "Growth %", "Good seller", "Stitched fresh", "Stitched aged", "Unstitched pcs",
    "Expected demand", "Need after stock credit", "Action", "Stitch qty", "Buy/Make qty", "Fabric needed", "Fabric unit",
    "Tech pack no.", "Tech pack version", "Tech pack status",
    "Made (all-time)", "Extra (made - sold, all-time)",
    ...(hasRange ? ["Sold (in range)", "Net (in range)", "Made (in range)", "Extra (in range)"] : [])];
  const values = rows.map((row) => [
    row.design_no, row.name, row.division, row.section, row.department, row.vendor_name || "Unavailable",
    ...years.map((y) => row.years?.[y]?.qty ?? 0), ...years.map((y) => row.years?.[y]?.net ?? 0),
    row.trend, row.growth_pct ?? "", row.is_good ? "Yes" : "No",
    row.stitched_fresh, row.stitched_aged, row.unstitched_pcs,
    row.expected_qty, row.need_qty, row.action_label, row.stitch_qty, row.buy_qty, row.fabric_needed, row.fabric_unit,
    row.tech_pack_no, row.tech_pack_version, row.tech_pack_label,
    row.made_qty ?? 0, row.extra_qty ?? 0,
    ...(hasRange ? [row.range_qty ?? 0, row.range_net ?? 0, row.made_qty_range ?? 0, row.extra_qty_range ?? 0] : []),
  ]);
  const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [headers, ...values].map((row) => row.map(escape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "raphaaa-design-performance.csv"; link.click();
  URL.revokeObjectURL(url);
}

const WEEKLY_DESIGN_FILTERS = BASIC_PRODUCT_FILTERS;

function downloadDesignWeekly(rows, weeks) {
  const headers = ["Design No.", "Product", "Division", "Section", "Department", "Vendor",
    ...weeks.map((w) => `${w.start} to ${w.end} qty`), ...weeks.map((w) => `${w.start} to ${w.end} net`),
    "Total qty (window)", "Total net (window)", "Current week qty", "Previous week qty", "Week-on-week change %"];
  const values = rows.map((row) => [
    row.design_no, row.name, row.division, row.section, row.department, row.vendor_name || "Unavailable",
    ...weeks.map((w) => row.weeks?.[w.key]?.qty ?? 0), ...weeks.map((w) => row.weeks?.[w.key]?.net ?? 0),
    row.total_qty, row.total_net, row.current_week_qty, row.previous_week_qty, row.delta_pct ?? "",
  ]);
  const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [headers, ...values].map((row) => row.map(escape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "raphaaa-design-weekly-sales.csv"; link.click();
  URL.revokeObjectURL(url);
}

function DesignWeeklyView() {
  const [weeksCount, setWeeksCount] = useState(8);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      setData(await faFetch(`/api/forecast-analytics/design-performance/raphaaa/weekly?weeks=${weeksCount}`));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [weeksCount]);
  useEffect(() => { load(); }, [load]);

  const rows = React.useMemo(() => data?.rows || [], [data]);
  const weeks = data?.weeks || [];
  const visibleRows = React.useMemo(
    () => filterProductRows(rows, search, filters, WEEKLY_DESIGN_FILTERS),
    [rows, search, filters],
  );
  const movers = React.useMemo(
    () => [...rows].filter((r) => r.delta_pct != null).sort((a, b) => b.delta_pct - a.delta_pct).slice(0, 5),
    [rows],
  );

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h4 className="text-base font-black text-slate-900">Weekly sales — by Design No.</h4>
            <p className="mt-1 text-sm text-slate-600">Real sales only (no forecasting), summed per calendar week (Mon–Sun) for every design, so a weekly reviewer can see what's moving right now without waiting for the financial-year view.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">Weeks shown
              <select value={weeksCount} onChange={(e) => setWeeksCount(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[1, 2, 4, 6, 8, 12, 16, 26].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={14} />{loading ? "Calculating…" : "Recalculate"}</button>
          </div>
        </div>
        {data && <p className="mt-3 text-xs text-slate-500">Weeks compared: {weeks[0]?.start} to {weeks[weeks.length - 1]?.end} · current week: {data.current_week} · {data.data_quality?.bills_scanned || 0} bills scanned.</p>}
      </div>

      <ProductFilterPanel rows={rows} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters} fields={WEEKLY_DESIGN_FILTERS} title="Design filters" description="The table and CSV export below use this same filtered set of designs." />

      {data && <>
        <div className="grid gap-4 sm:grid-cols-3">
          <StatTile label="Designs with sales in window" value={rows.length.toLocaleString("en-IN")} />
          <StatTile label="Sold this week" value={rows.reduce((s, r) => s + (r.current_week_qty || 0), 0).toLocaleString("en-IN")} tone="emerald" />
          <StatTile label="Sold last week" value={rows.reduce((s, r) => s + (r.previous_week_qty || 0), 0).toLocaleString("en-IN")} />
        </div>

        {movers.length > 0 && (
          <div className="fa-panel p-4">
            <p className="text-xs font-black uppercase tracking-wide text-slate-500">Biggest week-on-week gainers</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-5">
              {movers.map((r) => (
                <div key={r.design_key} className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <p className="truncate text-sm font-black text-slate-900" title={r.design_no}>{r.design_no}</p>
                  <p className="text-xs font-bold text-emerald-700">{r.current_week_qty.toLocaleString("en-IN")} this week</p>
                  <p className="text-[10px] text-emerald-600">+{r.delta_pct}% vs last week</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="fa-panel overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div><h4 className="text-sm font-black text-slate-900">Every design, week by week</h4><p className="mt-1 text-xs text-slate-500">Sorted by this week's qty, highest first.</p></div>
            <button type="button" onClick={() => downloadDesignWeekly(visibleRows, weeks)} disabled={!visibleRows.length} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 disabled:opacity-50"><Download size={14} />Export filtered CSV</button>
          </div>
          <div className="max-h-[560px] overflow-auto">
            <table className="min-w-[1200px] w-full text-xs">
              <thead className="sticky top-0 z-10"><tr>
                {["Design / hierarchy", "Vendor", ...weeks.map((w) => w.start), "Total", "This week", "Last week", "WoW change"].map((heading) => (
                  <th key={heading} className="whitespace-nowrap px-3 py-3 text-left font-black uppercase">{heading}</th>
                ))}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {!visibleRows.length ? (
                  <tr><td colSpan={7 + weeks.length} className="px-4 py-10 text-center text-slate-400">{loading ? "Calculating…" : "No designs sold in this window match the selected filters."}</td></tr>
                ) : visibleRows.map((row) => (
                  <tr key={row.design_key}>
                    <td className="px-3 py-3"><p className="max-w-[220px] font-bold text-slate-900">{row.design_no}{row.name ? ` · ${row.name}` : ""}</p><p className="mt-0.5 text-[10px] text-slate-500">{[row.division, row.section, row.department].filter(Boolean).join(" / ")}</p></td>
                    <td className="px-3 py-3">{row.vendor_name || "Unavailable"}</td>
                    {weeks.map((w) => <td key={w.key} className="px-3 py-3">{Number(row.weeks?.[w.key]?.qty || 0).toLocaleString("en-IN")}</td>)}
                    <td className="px-3 py-3 font-bold">{row.total_qty.toLocaleString("en-IN")}</td>
                    <td className="px-3 py-3 font-bold">{row.current_week_qty.toLocaleString("en-IN")}</td>
                    <td className="px-3 py-3">{row.previous_week_qty.toLocaleString("en-IN")}</td>
                    <td className="px-3 py-3">
                      {row.delta_pct == null ? <span className="text-slate-400">—</span> : (
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${row.delta_pct > 0 ? "bg-emerald-50 text-emerald-700 border-emerald-200" : row.delta_pct < 0 ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>
                          {row.delta_pct > 0 ? <TrendingUp size={11} /> : row.delta_pct < 0 ? <TrendingDown size={11} /> : <Minus size={11} />}{row.delta_pct > 0 ? "+" : ""}{row.delta_pct}%
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>}
    </div>
  );
}

const EXPLORER_DIMENSIONS = [
  ["consolidated", "Consolidated (all)", (r) => `${r.design_no} · ${r.size}`],
  ["designs", "Design No.", (r) => r.design_no],
  ["by_size", "Size", (r) => r.size],
  ["by_division", "Division", (r) => r.division],
  ["by_section", "Section", (r) => r.section],
  ["by_department", "Department", (r) => r.department],
  ["by_vendor", "Vendor", (r) => r.vendor_name],
];

function defaultExplorerDates() {
  const to = new Date();
  const from = new Date(to.getTime() - 89 * 86400000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  return { dateFrom: fmt(from), dateTo: fmt(to) };
}

function SalesExplorerView() {
  const [{ dateFrom: initFrom, dateTo: initTo }] = useState(defaultExplorerDates);
  const [dateMode, setDateMode] = useState("range"); // "range" | "single"
  const [dateFrom, setDateFrom] = useState(initFrom);
  const [dateTo, setDateTo] = useState(initTo);
  const [singleDate, setSingleDate] = useState(initTo);
  const [selectedVendors, setSelectedVendors] = useState([]);
  const [vendorPickerOpen, setVendorPickerOpen] = useState(false);
  const [vendorSearch, setVendorSearch] = useState("");
  const [hierarchyFilters, setHierarchyFilters] = useState({ division: "", section: "", department: "", design_no: "" });
  const [dimension, setDimension] = useState("consolidated");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);

  const effectiveFrom = dateMode === "single" ? singleDate : dateFrom;
  const effectiveTo = dateMode === "single" ? singleDate : dateTo;

  const buildParams = useCallback(() => {
    const params = new URLSearchParams({ date_from: effectiveFrom, date_to: effectiveTo });
    if (selectedVendors.length) params.set("vendor_names", selectedVendors.join(","));
    if (hierarchyFilters.division) params.set("division", hierarchyFilters.division);
    if (hierarchyFilters.section) params.set("section", hierarchyFilters.section);
    if (hierarchyFilters.department) params.set("department", hierarchyFilters.department);
    if (hierarchyFilters.design_no) params.set("design_no", hierarchyFilters.design_no);
    return params;
  }, [effectiveFrom, effectiveTo, selectedVendors, hierarchyFilters]);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      setData(await faFetch(`/api/forecast-analytics/design-performance/raphaaa/explorer?${buildParams()}`));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [buildParams]);

  useEffect(() => { load(); }, [load]);

  const vendorsAvailable = data?.vendors_available || [];
  const visibleVendorOptions = React.useMemo(
    () => vendorsAvailable.filter((v) => v.toLowerCase().includes(vendorSearch.trim().toLowerCase())),
    [vendorsAvailable, vendorSearch],
  );
  const toggleVendor = (v) => setSelectedVendors((old) => old.includes(v) ? old.filter((x) => x !== v) : [...old, v]);
  const setHierarchyFilter = (key, value) => setHierarchyFilters((old) => ({ ...old, [key]: value }));
  const clearAllFilters = () => { setSelectedVendors([]); setHierarchyFilters({ division: "", section: "", department: "", design_no: "" }); };
  const hasActiveFilters = Boolean(selectedVendors.length || hierarchyFilters.division || hierarchyFilters.section || hierarchyFilters.department || hierarchyFilters.design_no);

  const [dimKey, dimLabel, dimLabelFn] = EXPLORER_DIMENSIONS.find(([k]) => k === dimension) || EXPLORER_DIMENSIONS[0];
  const rows = React.useMemo(() => (data?.[dimKey] || []), [data, dimKey]);
  const chartRows = React.useMemo(
    () => rows.slice(0, 10).map((r) => ({ label: String(dimLabelFn(r) || "—").slice(0, 28), qty: r.qty })),
    [rows, dimLabelFn],
  );
  const summary = data?.summary || {};

  const exportXlsx = async () => {
    setExporting(true);
    try {
      const params = buildParams();
      const res = await fetch(`${API_BASE_URL}/api/forecast-analytics/design-performance/raphaaa/explorer/export?${params}`, {
        headers: { Authorization: `Bearer ${getAdminToken()}` },
      });
      if (!res.ok) throw new Error("Export failed.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `raphaaa-design-sales-explorer_${effectiveFrom}_to_${effectiveTo}.xlsx`; link.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e.message); } finally { setExporting(false); }
  };

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h4 className="text-base font-black text-slate-900">Sales Explorer — by vendor, design, size &amp; hierarchy</h4>
            <p className="mt-1 text-sm text-slate-600">Pick one, several, or all vendors, a date range or one specific date, and narrow by division/section/department/design — then switch the view below to see which designs sold most, and the same filtered window sliced by size, division, section, department or vendor.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
              <button type="button" onClick={() => setDateMode("range")} className={`rounded-md px-2.5 py-1.5 text-xs font-bold transition ${dateMode === "range" ? "bg-white text-indigo-700 shadow" : "text-slate-500"}`}>Date range</button>
              <button type="button" onClick={() => setDateMode("single")} className={`rounded-md px-2.5 py-1.5 text-xs font-bold transition ${dateMode === "single" ? "bg-white text-indigo-700 shadow" : "text-slate-500"}`}>Specific date</button>
            </div>
            {dateMode === "range" ? <>
              <label className="text-xs font-bold text-slate-600">From
                <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm" />
              </label>
              <label className="text-xs font-bold text-slate-600">To
                <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm" />
              </label>
            </> : (
              <label className="text-xs font-bold text-slate-600">Date
                <input type="date" value={singleDate} onChange={(e) => setSingleDate(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm" />
              </label>
            )}
            <div className="relative">
              <span className="block text-xs font-bold text-slate-600">Vendors</span>
              <button type="button" onClick={() => setVendorPickerOpen((v) => !v)} className="mt-1 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm font-semibold text-slate-700 min-w-[160px]">
                {selectedVendors.length ? `${selectedVendors.length} selected` : "All vendors"}
              </button>
              {vendorPickerOpen && (
                <div className="absolute right-0 z-20 mt-1 w-80 rounded-xl border bg-white p-3 shadow-xl">
                  <input value={vendorSearch} onChange={(e) => setVendorSearch(e.target.value)} placeholder="Search vendor" className="w-full rounded-lg border px-2.5 py-1.5 text-xs" />
                  <div className="mt-2 flex items-center justify-between text-xs font-bold text-indigo-600">
                    <button type="button" onClick={() => setSelectedVendors([])}>All vendors</button>
                    <button type="button" onClick={() => setVendorPickerOpen(false)}>Done</button>
                  </div>
                  <div className="mt-2 max-h-56 overflow-auto">
                    {visibleVendorOptions.map((v) => (
                      <label key={v} className="flex items-center gap-2 py-1 text-xs text-slate-700">
                        <input type="checkbox" checked={selectedVendors.includes(v)} onChange={() => toggleVendor(v)} />
                        <span className="truncate">{v}</span>
                      </label>
                    ))}
                    {!visibleVendorOptions.length && <p className="py-2 text-center text-xs text-slate-400">No match.</p>}
                  </div>
                </div>
              )}
            </div>
            <button onClick={exportXlsx} disabled={exporting || !rows.length} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 disabled:opacity-50"><Download size={14} />{exporting ? "Exporting…" : "Export Excel"}</button>
            <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={14} />{loading ? "Calculating…" : "Refresh"}</button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-2 border-t pt-4">
          <label className="text-xs font-bold text-slate-600">Division
            <select value={hierarchyFilters.division} onChange={(e) => setHierarchyFilter("division", e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm min-w-[140px]">
              <option value="">All divisions</option>
              {(data?.divisions_available || []).map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-600">Section
            <select value={hierarchyFilters.section} onChange={(e) => setHierarchyFilter("section", e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm min-w-[140px]">
              <option value="">All sections</option>
              {(data?.sections_available || []).map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-600">Department
            <select value={hierarchyFilters.department} onChange={(e) => setHierarchyFilter("department", e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm min-w-[140px]">
              <option value="">All departments</option>
              {(data?.departments_available || []).map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-600">Design No.
            <input value={hierarchyFilters.design_no} onChange={(e) => setHierarchyFilter("design_no", e.target.value)} placeholder="e.g. MTC7144" className="mt-1 block rounded-lg border px-2.5 py-2 text-sm" />
          </label>
          {hasActiveFilters && <button type="button" onClick={clearAllFilters} className="text-xs font-bold text-slate-500 hover:text-slate-700 pb-2">Clear all filters</button>}
        </div>
      </div>

      {data && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Units sold" value={summary.total_qty?.toLocaleString("en-IN")} />
          <StatTile label="Net sales" value={formatMoney(summary.total_net)} tone="emerald" />
          <StatTile label="Designs with sales" value={summary.design_count?.toLocaleString("en-IN")} />
          <StatTile label="Bills scanned" value={summary.bills_scanned?.toLocaleString("en-IN")} />
        </div>

        <div className="fa-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="text-sm font-black text-slate-900">View by</h4>
            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
              {EXPLORER_DIMENSIONS.map(([key, label]) => (
                <button key={key} type="button" onClick={() => setDimension(key)} className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${dimension === key ? "bg-white text-indigo-700 shadow" : "text-slate-500 hover:text-slate-800"}`}>{label}</button>
              ))}
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-500">Top 10 by units sold, for {selectedVendors.length ? `${selectedVendors.length} selected vendor(s)` : "all vendors"}, {dateFrom} to {dateTo}.</p>
          <div className="mt-4 h-[320px]">
            {chartRows.length ? <ResponsiveContainer width="100%" height="100%">
              <RechartsBarChart data={chartRows} layout="vertical" margin={{ top: 5, right: 18, left: 8, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" allowDecimals={false} />
                <YAxis type="category" dataKey="label" width={150} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(value) => [Number(value).toLocaleString("en-IN"), "Units sold"]} />
                <Bar dataKey="qty" name="Units sold" fill="#6366f1" radius={[0, 3, 3, 0]} />
              </RechartsBarChart>
            </ResponsiveContainer> : <div className="flex h-full items-center justify-center text-sm text-slate-400">No sales in this window.</div>}
          </div>
        </div>

        <div className="fa-panel overflow-hidden p-0">
          <div className="overflow-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr>
                  {dimKey === "consolidated"
                    ? ["Design No.", "Size", "Name", "Division", "Section", "Department", "Vendor", "Qty sold", "Net sales", "Stock left"].map((h) => <th key={h} className="sticky top-0 bg-white px-3 py-2 text-left font-black uppercase text-slate-500">{h}</th>)
                    : dimKey === "designs"
                    ? ["Design No.", "Name", "Division", "Section", "Department", "Vendor", "Qty sold", "Net sales", "Stock left"].map((h) => <th key={h} className="sticky top-0 bg-white px-3 py-2 text-left font-black uppercase text-slate-500">{h}</th>)
                    : [dimLabel, "Qty sold", "Net sales", "Stock left"].map((h) => <th key={h} className="sticky top-0 bg-white px-3 py-2 text-left font-black uppercase text-slate-500">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.length ? rows.map((row, i) => (
                  <tr key={row.design_key ? `${row.design_key}-${row.size || ""}` : `${dimKey}-${i}`}>
                    {dimKey === "consolidated" ? <>
                      <td className="px-3 py-2 font-bold text-slate-900">{row.design_no}</td>
                      <td className="px-3 py-2 font-semibold text-slate-700">{row.size}</td>
                      <td className="px-3 py-2 text-slate-600">{row.name}</td>
                      <td className="px-3 py-2 text-slate-600">{row.division}</td>
                      <td className="px-3 py-2 text-slate-600">{row.section}</td>
                      <td className="px-3 py-2 text-slate-600">{row.department}</td>
                      <td className="px-3 py-2 text-slate-600">{row.vendor_name}</td>
                    </> : dimKey === "designs" ? <>
                      <td className="px-3 py-2 font-bold text-slate-900">{row.design_no}</td>
                      <td className="px-3 py-2 text-slate-600">{row.name}</td>
                      <td className="px-3 py-2 text-slate-600">{row.division}</td>
                      <td className="px-3 py-2 text-slate-600">{row.section}</td>
                      <td className="px-3 py-2 text-slate-600">{row.department}</td>
                      <td className="px-3 py-2 text-slate-600">{row.vendor_name}</td>
                    </> : <td className="px-3 py-2 font-bold text-slate-900">{dimLabelFn(row)}</td>}
                    <td className="px-3 py-2 font-semibold text-slate-800">{row.qty.toLocaleString("en-IN")}</td>
                    <td className="px-3 py-2 text-slate-600">{formatMoney(row.net)}</td>
                    <td className="px-3 py-2 font-semibold text-slate-700">{Number(row.stock_left || 0).toLocaleString("en-IN")}</td>
                  </tr>
                )) : <tr><td colSpan={10} className="px-3 py-6 text-center text-slate-400">No sales match this filter.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </>}
    </div>
  );
}

const RESTOCK_STATUS_STYLE = {
  reorder_now: { label: "Reorder now", bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200" },
  watch: { label: "Watch", bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200" },
  ok: { label: "OK", bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200" },
};

function RestockAlertsView() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [statusFilter, setStatusFilter] = useState("alerts"); // "alerts" = reorder_now + watch only, "all" = everything

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      setData(await faFetch(`/api/forecast-analytics/design-performance/raphaaa/restock-alerts?days=${days}`));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [days]);
  useEffect(() => { load(); }, [load]);

  const rows = data?.rows || [];
  const visibleRows = React.useMemo(
    () => (statusFilter === "all" ? rows : rows.filter((r) => r.status !== "ok")),
    [rows, statusFilter],
  );
  const chartRows = React.useMemo(
    () => [...rows].sort((a, b) => b.qty_sold - a.qty_sold).slice(0, 10)
      .map((r) => ({ label: `${(r.design_no || "").slice(0, 14)} · ${r.size || "—"}`, qty_sold: r.qty_sold })),
    [rows],
  );
  const summary = data?.summary || {};

  const exportCsv = () => {
    if (!visibleRows.length) return;
    const headers = ["Design No.", "Size", "Name", "Units sold", "Stock left", "Weeks cover", "Status"];
    const values = visibleRows.map((row) => [
      row.design_no, row.size, row.name, row.qty_sold, row.stock_left,
      row.weeks_cover == null ? "" : row.weeks_cover, RESTOCK_STATUS_STYLE[row.status]?.label || row.status,
    ]);
    const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [headers, ...values].map((row) => row.map(escape).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `raphaaa-restock-alerts_${days}d_${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    if (!visibleRows.length) return;
    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    doc.setFontSize(14);
    doc.text("Restock Alerts — by Design No. and size", 40, 40);
    doc.setFontSize(10);
    doc.text(`Window: last ${days} days  |  Generated: ${new Date().toLocaleString("en-IN")}`, 40, 58);
    doc.text(`Reorder now: ${summary.reorder_now ?? 0}  |  Watch: ${summary.watch ?? 0}  |  OK: ${summary.ok ?? 0}  |  Units sold: ${summary.total_qty_sold ?? 0}`, 40, 72);
    autoTable(doc, {
      startY: 86,
      head: [["Design No.", "Size", "Name", "Sold", "Stock left", "Weeks cover", "Status"]],
      body: visibleRows.map((row) => [
        row.design_no, row.size || "—", row.name, row.qty_sold, row.stock_left,
        row.weeks_cover == null ? "—" : row.weeks_cover, RESTOCK_STATUS_STYLE[row.status]?.label || row.status,
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255] },
    });
    doc.save(`raphaaa-restock-alerts_${days}d_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h4 className="text-base font-black text-slate-900">Restock alerts — by Design No. and size</h4>
            <p className="mt-1 text-sm text-slate-600">Real units sold in the selected window, matched against current stock (central + stores) for that exact design/size, so you can see what to reorder and in what size without opening a spreadsheet. "Reorder now" means it sold recently and is already at zero stock; "Watch" means under 3 weeks of cover at the current sell rate.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">Window
              <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[7, 14, 30].map((value) => <option key={value} value={value}>{value === 7 ? "Last 7 days" : `Last ${value} days`}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">Show
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                <option value="alerts">Reorder + Watch only</option>
                <option value="all">Everything</option>
              </select>
            </label>
            <button onClick={exportCsv} disabled={!visibleRows.length} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 disabled:opacity-50"><Download size={14} />Export Excel</button>
            <button onClick={exportPdf} disabled={!visibleRows.length} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 disabled:opacity-50"><Download size={14} />Export PDF</button>
            <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={14} />{loading ? "Calculating…" : "Recalculate"}</button>
          </div>
        </div>
      </div>

      {data && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Reorder now" value={summary.reorder_now?.toLocaleString("en-IN")} tone="rose" />
          <StatTile label="Watch (under 3 weeks cover)" value={summary.watch?.toLocaleString("en-IN")} tone="amber" />
          <StatTile label="Healthy stock" value={summary.ok?.toLocaleString("en-IN")} tone="emerald" />
          <StatTile label={`Units sold (${days}d)`} value={summary.total_qty_sold?.toLocaleString("en-IN")} />
        </div>

        <div className="fa-panel p-5">
          <h4 className="text-sm font-black text-slate-900">Top sellers this window</h4>
          <p className="mt-1 text-xs text-slate-500">Top 10 design + size combinations by units sold, in the selected window.</p>
          <div className="mt-4 h-[320px]">
            {chartRows.length ? <ResponsiveContainer width="100%" height="100%">
              <RechartsBarChart data={chartRows} layout="vertical" margin={{ top: 5, right: 18, left: 24, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" allowDecimals={false} />
                <YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(value) => [Number(value).toLocaleString("en-IN"), "Units sold"]} />
                <Bar dataKey="qty_sold" name="Units sold" fill="#6366f1" radius={[0, 3, 3, 0]} />
              </RechartsBarChart>
            </ResponsiveContainer> : <div className="flex h-full items-center justify-center text-sm text-slate-400">No sales in this window.</div>}
          </div>
        </div>

        <div className="fa-panel overflow-hidden p-0">
          <div className="overflow-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr>
                  {["Design No.", "Size", "Name", "Sold", "Stock left", "Weeks cover", "Status"].map((h) => (
                    <th key={h} className="sticky top-0 bg-white px-3 py-2 text-left font-black uppercase text-slate-500">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRows.length ? visibleRows.map((row) => {
                  const style = RESTOCK_STATUS_STYLE[row.status] || RESTOCK_STATUS_STYLE.ok;
                  return (
                    <tr key={`${row.design_no}__${row.size}`}>
                      <td className="px-3 py-2 font-bold text-slate-900">{row.design_no}</td>
                      <td className="px-3 py-2 font-semibold text-slate-700">{row.size || "—"}</td>
                      <td className="px-3 py-2 text-slate-600">{row.name}</td>
                      <td className="px-3 py-2 font-semibold text-slate-800">{row.qty_sold.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2 text-slate-600">{row.stock_left.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2 text-slate-600">{row.weeks_cover == null ? "—" : row.weeks_cover}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${style.bg} ${style.text} ${style.border}`}>{style.label}</span>
                      </td>
                    </tr>
                  );
                }) : <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-400">No rows match this filter.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </>}
    </div>
  );
}

function DesignPerformanceView() {
  const [innerTab, setInnerTab] = useState("yearly");
  const [historyYears, setHistoryYears] = useState(2);
  const [goodTopPct, setGoodTopPct] = useState(30);
  const [maxDeclinePct, setMaxDeclinePct] = useState(50);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const hasRange = Boolean(dateFrom || dateTo);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams({
        history_years: historyYears, good_top_pct: goodTopPct, max_decline_pct: maxDeclinePct,
      });
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      setData(await faFetch(`/api/forecast-analytics/design-performance/raphaaa?${params}`));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [historyYears, goodTopPct, maxDeclinePct, dateFrom, dateTo]);

  useEffect(() => { load(); }, [load]);

  const [sortByRange, setSortByRange] = useState(true);
  const rows = React.useMemo(() => data?.rows || [], [data]);
  const years = data?.years || [];
  const visibleRows = React.useMemo(() => {
    const filtered = filterProductRows(rows, search, filters, DESIGN_PERFORMANCE_FILTERS);
    if (hasRange && sortByRange) {
      // Best-in-range first, same list the user is already filtering --
      // the backend's own order (action priority / all-time total) stays
      // the default otherwise, since that's what drives the stitch/buy
      // workflow this screen also supports.
      return [...filtered].sort((a, b) => (b.range_qty || 0) - (a.range_qty || 0));
    }
    return filtered;
  }, [rows, search, filters, hasRange, sortByRange]);
  const topInRange = React.useMemo(
    () => (hasRange ? [...rows].filter((r) => r.range_qty > 0).sort((a, b) => b.range_qty - a.range_qty).slice(0, 5) : []),
    [rows, hasRange],
  );
  const summary = data?.summary || {};

  const [dailyDesign, setDailyDesign] = useState(null);
  const [dailyData, setDailyData] = useState(null);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [dailyError, setDailyError] = useState(null);

  const openDailySales = useCallback(async (row) => {
    setDailyDesign(row);
    setDailyData(null);
    setDailyError(null);
    setDailyLoading(true);
    try {
      const params = new URLSearchParams({ design_no: row.design_no });
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      setDailyData(await faFetch(`/api/forecast-analytics/design-performance/raphaaa/daily?${params}`));
    } catch (e) { setDailyError(e.message); } finally { setDailyLoading(false); }
  }, [dateFrom, dateTo]);

  return (
    <div className="space-y-5">
      <div className="flex gap-1 rounded-xl bg-slate-100 p-1 w-max">
        <button type="button" onClick={() => setInnerTab("yearly")} className={`rounded-lg px-4 py-2 text-xs font-bold transition ${innerTab === "yearly" ? "bg-white text-indigo-700 shadow" : "text-slate-500 hover:text-slate-800"}`}>By Financial Year</button>
        <button type="button" onClick={() => setInnerTab("weekly")} className={`rounded-lg px-4 py-2 text-xs font-bold transition ${innerTab === "weekly" ? "bg-white text-indigo-700 shadow" : "text-slate-500 hover:text-slate-800"}`}>Weekly Trend</button>
        <button type="button" onClick={() => setInnerTab("restock")} className={`rounded-lg px-4 py-2 text-xs font-bold transition ${innerTab === "restock" ? "bg-white text-indigo-700 shadow" : "text-slate-500 hover:text-slate-800"}`}>Restock Alerts</button>
        <button type="button" onClick={() => setInnerTab("explorer")} className={`rounded-lg px-4 py-2 text-xs font-bold transition ${innerTab === "explorer" ? "bg-white text-indigo-700 shadow" : "text-slate-500 hover:text-slate-800"}`}>Sales Explorer</button>
      </div>
      {innerTab === "weekly" && <DesignWeeklyView />}
      {innerTab === "restock" && <RestockAlertsView />}
      {innerTab === "explorer" && <SalesExplorerView />}
      {innerTab === "yearly" && <>
      <ErrorBanner message={error} />
      {dailyDesign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setDailyDesign(null)}>
          <div className="max-h-[80vh] w-full max-w-2xl overflow-auto rounded-xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-sm font-black text-slate-900">{dailyDesign.design_no}{dailyDesign.name ? ` · ${dailyDesign.name}` : ""}</h4>
                <p className="mt-0.5 text-xs text-slate-500">Date-wise sold{dateFrom || dateTo ? ` (${dateFrom || "start"} to ${dateTo || "today"})` : " (all history)"}</p>
              </div>
              <button type="button" onClick={() => setDailyDesign(null)} className="rounded-lg border px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-50">Close</button>
            </div>
            {dailyError && <p className="mt-3 text-xs font-semibold text-rose-600">{dailyError}</p>}
            {dailyLoading ? (
              <p className="mt-6 text-center text-xs text-slate-400">Loading…</p>
            ) : dailyData && (
              <>
                <div className="mt-3 flex gap-4 rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
                  <span>Total sold: <span className="text-slate-900">{Number(dailyData.total_qty).toLocaleString("en-IN")}</span></span>
                  <span>Total net: <span className="text-slate-900">{formatMoney(dailyData.total_net)}</span></span>
                </div>
                <div className="mt-3 max-h-96 overflow-auto">
                  <table className="min-w-full text-xs">
                    <thead><tr>{["Date", "Qty sold", "Net sales", "Bills"].map((h) => <th key={h} className="sticky top-0 bg-white px-3 py-2 text-left font-black uppercase text-slate-500">{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {dailyData.days.length ? dailyData.days.map((d) => (
                        <tr key={d.date}>
                          <td className="px-3 py-2 font-semibold text-slate-800">{d.date}</td>
                          <td className="px-3 py-2">{Number(d.qty).toLocaleString("en-IN")}</td>
                          <td className="px-3 py-2">{formatMoney(d.net)}</td>
                          <td className="px-3 py-2 text-slate-400">{d.bills}</td>
                        </tr>
                      )) : <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-400">No sales for this design in this window.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h4 className="text-base font-black text-slate-900">Design performance — by Design No.</h4>
            <p className="mt-1 text-sm text-slate-600">Sales for every Design No. across financial years, next to stitched stock and unstitched pieces on hand, with what to do about each design.</p>
            <p className="mt-2 rounded-lg bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800">{data?.policy?.formula}</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">Years shown
              <select value={historyYears} onChange={(e) => setHistoryYears(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">Good seller = top
              <select value={goodTopPct} onChange={(e) => setGoodTopPct(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[10, 20, 30, 40, 50, 100].map((value) => <option key={value} value={value}>{value}%</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">Unless it fell more than
              <select value={maxDeclinePct} onChange={(e) => setMaxDeclinePct(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[20, 30, 50, 75, 100].map((value) => <option key={value} value={value}>{value}%</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">From (optional)
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm" />
            </label>
            <label className="text-xs font-bold text-slate-600">To (optional)
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm" />
            </label>
            {hasRange && (
              <button type="button" onClick={() => { setDateFrom(""); setDateTo(""); }} className="text-xs font-bold text-slate-500 hover:text-slate-700 self-end pb-2">Clear dates</button>
            )}
            <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={14} />{loading ? "Calculating…" : "Recalculate"}</button>
          </div>
        </div>
        {data && <p className="mt-3 text-xs text-slate-500">Years compared: {years.join(", ")} (current: {data.current_year}) · {data.data_quality?.bills_scanned || 0} bills scanned{data.data_quality?.sales_lines_without_design_no ? ` · ${data.data_quality.sales_lines_without_design_no} sales line(s) had no Design No. and were skipped` : ""}.</p>}
        {hasRange && <p className="mt-1 text-xs font-bold text-indigo-700">Day-wise range active: {dateFrom || "any date"} to {dateTo || "any date"} — "Sold/Made/Extra (range)" columns below reflect just this window; everything else on this screen is still all-time or by financial year.</p>}
      </div>

      <ProductFilterPanel rows={rows} search={search} setSearch={setSearch} filters={filters} setFilters={setFilters} fields={DESIGN_PERFORMANCE_FILTERS} title="Design filters" description="The table, totals and CSV export below use this same filtered set of designs." />

      {data && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Designs tracked" value={summary.designs?.toLocaleString("en-IN")} />
          <StatTile label="Good sellers" value={summary.good_designs?.toLocaleString("en-IN")} tone="emerald" />
          <StatTile label="Pieces to stitch" value={summary.stitch_pcs?.toLocaleString("en-IN")} tone="amber" />
          <StatTile label="Pieces still to buy/make" value={summary.buy_qty?.toLocaleString("en-IN")} />
        </div>

        {hasRange && data.range_summary && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <StatTile label="Sold in range" value={data.range_summary.total_qty?.toLocaleString("en-IN")} />
              <StatTile label="Made in range" value={data.range_summary.total_made?.toLocaleString("en-IN")} tone="amber" />
              <StatTile label="Extra in range (made - sold)" value={data.range_summary.total_extra?.toLocaleString("en-IN")} tone={data.range_summary.total_extra > 0 ? "amber" : "emerald"} />
            </div>
            {topInRange.length > 0 && (
              <div className="fa-panel p-4">
                <p className="text-xs font-black uppercase tracking-wide text-slate-500">Top sellers in range ({dateFrom || "any date"} to {dateTo || "any date"})</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-5">
                  {topInRange.map((r, i) => (
                    <div key={r.design_key} className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-[10px] font-black text-emerald-600">#{i + 1}</p>
                      <p className="truncate text-sm font-black text-slate-900" title={r.design_no}>{r.design_no}</p>
                      <p className="text-xs font-bold text-emerald-700">{r.range_qty.toLocaleString("en-IN")} sold</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm leading-6 text-indigo-900">
          <p className="font-black">In plain words</p>
          <p className="mt-1">
            Of <b>{summary.designs?.toLocaleString("en-IN")} designs</b>, <b>{summary.good_designs?.toLocaleString("en-IN")}</b> are good sellers.
            For those, RMS suggests stitching <b>{summary.stitch_pcs?.toLocaleString("en-IN")} unstitched pcs</b> already
            on hand ({formatUnitTotals(summary.fabric_needed_by_unit)} of fabric needed) across{" "}
            <b>{summary.stitch_designs?.toLocaleString("en-IN")} design(s)</b>, and buying or making{" "}
            <b>{summary.buy_qty?.toLocaleString("en-IN")} more pcs</b> where unstitched pieces aren't enough.
            {summary.clear_designs > 0 && <> Separately, <b>{summary.clear_designs} slow-selling design(s)</b> still have{" "}
              <b>{summary.clear_pcs?.toLocaleString("en-IN")} stitched pcs</b> left — clear these out instead of reordering.</>}
            {summary.stitch_waiting_on_tech_pack > 0 && <> <b>{summary.stitch_waiting_on_tech_pack} of the stitch suggestion(s)</b> can't go to stitching yet because that design has no released tech pack — see the Tech pack column.</>}
            {" "}Nothing is stitched or purchased automatically — use "Send to stitch" in Production &amp; Job Work → Hybrid Production
            (the same Design Nos. and piece counts show there automatically) and place any purchase through Procurement.
          </p>
        </div>

        <div className="fa-panel overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div><h4 className="text-sm font-black text-slate-900">Every design, what to do next</h4><p className="mt-1 text-xs text-slate-500">{hasRange && sortByRange ? "Sorted by units sold in the selected date range, highest first." : "Sorted so the designs needing action come first."}</p></div>
            <div className="flex flex-wrap items-center gap-2">
              {hasRange && (
                <button type="button" onClick={() => setSortByRange((v) => !v)} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">
                  {sortByRange ? "Switch to action-priority order" : "Sort by best sellers in range"}
                </button>
              )}
              <button type="button" onClick={() => downloadDesignPerformance(visibleRows, years, hasRange)} disabled={!visibleRows.length} className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 disabled:opacity-50"><Download size={14} />Export filtered CSV</button>
            </div>
          </div>
          <div className="max-h-[560px] overflow-auto">
            <table className="min-w-[1500px] w-full text-xs">
              <thead className="sticky top-0 z-10"><tr>
                {[
                  "Design / hierarchy", "Vendor", ...years.map((y) => `${y} sold`), "Trend",
                  "Stitched (fresh/aged)", "Unstitched pcs", "Made (all-time)", "Extra (all-time)",
                  ...(hasRange ? ["Sold (range)", "Made (range)", "Extra (range)"] : []),
                  "Need", "Tech pack", "Action", "Split",
                ].map((heading) => <th key={heading} className="whitespace-nowrap px-3 py-3 text-left font-black uppercase">{heading}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {!visibleRows.length ? <tr><td colSpan={12 + years.length + (hasRange ? 3 : 0)} className="px-4 py-10 text-center text-slate-400">{loading ? "Calculating…" : "No designs match the selected filters."}</td></tr> : visibleRows.map((row) => {
                  const style = DESIGN_ACTION_STYLE[row.action] || DESIGN_ACTION_STYLE.none;
                  return (
                    <tr key={row.design_key}>
                      <td className="px-3 py-3"><button type="button" onClick={() => openDailySales(row)} className="max-w-[220px] text-left font-bold text-indigo-700 underline decoration-dotted hover:text-indigo-900">{row.design_no}{row.name ? ` · ${row.name}` : ""}</button><p className="mt-0.5 text-[10px] text-slate-500">{[row.division, row.section, row.department].filter(Boolean).join(" / ")}</p></td>
                      <td className="px-3 py-3">{row.vendor_name || "Unavailable"}</td>
                      {years.map((y) => <td key={y} className="px-3 py-3">{Number(row.years?.[y]?.qty || 0).toLocaleString("en-IN")}</td>)}
                      <td className="px-3 py-3"><span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${row.trend === "Growing" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : row.trend === "Declining" ? "bg-rose-50 text-rose-700 border-rose-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>{row.trend === "Growing" ? <TrendingUp size={11} /> : row.trend === "Declining" ? <TrendingDown size={11} /> : <Minus size={11} />}{row.trend}</span>{row.growth_pct != null && <span className="mt-0.5 block text-[10px] text-slate-400">{row.growth_pct > 0 ? "+" : ""}{row.growth_pct}%</span>}</td>
                      <td className="px-3 py-3">{row.stitched_fresh} / {row.stitched_aged}</td>
                      <td className="px-3 py-3 font-bold">{row.unstitched_pcs}</td>
                      <td className="px-3 py-3 font-bold">{Number(row.made_qty || 0).toLocaleString("en-IN")}</td>
                      <td className={`px-3 py-3 font-bold ${row.extra_qty > 0 ? "text-amber-700" : "text-slate-400"}`}>{Number(row.extra_qty || 0).toLocaleString("en-IN")}</td>
                      {hasRange && <>
                        <td className="px-3 py-3">{Number(row.range_qty || 0).toLocaleString("en-IN")}</td>
                        <td className="px-3 py-3">{Number(row.made_qty_range || 0).toLocaleString("en-IN")}</td>
                        <td className={`px-3 py-3 font-bold ${row.extra_qty_range > 0 ? "text-amber-700" : "text-slate-400"}`}>{Number(row.extra_qty_range || 0).toLocaleString("en-IN")}</td>
                      </>}
                      <td className="px-3 py-3 font-bold text-indigo-700">{row.need_qty}</td>
                      <td className="px-3 py-3"><span className={`rounded-full border px-2 py-1 text-[10px] font-black ${TECH_PACK_STYLE[row.tech_pack_label] || TECH_PACK_STYLE.Missing}`}>{row.tech_pack_label || "Missing"}</span>{row.tech_pack_no && <span className="mt-1 block font-mono text-[10px] text-slate-500">{row.tech_pack_no}{row.tech_pack_version ? ` · ${row.tech_pack_version}` : ""}</span>}</td>
                      <td className="px-3 py-3"><span className={`rounded-full border px-2 py-1 text-[10px] font-black ${style.cls}`}>{style.label}</span><p className="mt-1 max-w-[240px] text-[10px] leading-4 text-slate-500">{row.reason}</p>{row.tech_pack_hint && <p className="mt-1 max-w-[240px] text-[10px] font-semibold leading-4 text-indigo-600">{row.tech_pack_hint}</p>}</td>
                      <td className="px-3 py-3">{row.stitch_qty > 0 && <span className="block font-bold text-teal-700">Stitch {row.stitch_qty}</span>}{row.buy_qty > 0 && <span className="block font-bold text-indigo-700">Buy {row.buy_qty}</span>}{row.fabric_needed > 0 && <span className="block text-[10px] text-slate-400">{row.fabric_needed} {row.fabric_unit} fabric</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {data.section_summary?.length > 0 && <div className="fa-panel overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4"><h4 className="text-sm font-black text-slate-900">Roll-up by section &amp; department</h4><p className="mt-1 text-xs text-slate-500">Same shape as a manual purchase-plan sheet — Section, Department, and the pieces to stitch, buy or clear.</p></div>
          <div className="max-h-80 overflow-auto">
            <table className="min-w-[860px] w-full text-xs">
              <thead><tr>{["Section", "Department", "Designs", "Good sellers", "Stitched on hand", "Unstitched pcs", "Need (good sellers)", "Stitch qty", "Buy/Make qty", "Clear qty"].map((h) => <th key={h} className="px-4 py-3 text-left font-black uppercase">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.section_summary.map((g) => (
                  <tr key={`${g.section}-${g.department}`}>
                    <td className="px-4 py-3">{g.section || "—"}</td>
                    <td className="px-4 py-3 font-bold">{g.department || "—"}</td>
                    <td className="px-4 py-3">{g.designs}</td>
                    <td className="px-4 py-3">{g.good_designs}</td>
                    <td className="px-4 py-3">{g.stitched_total}</td>
                    <td className="px-4 py-3">{g.unstitched_pcs}</td>
                    <td className="px-4 py-3 font-bold text-indigo-700">{g.need_qty}</td>
                    <td className="px-4 py-3 font-bold text-teal-700">{g.stitch_qty}</td>
                    <td className="px-4 py-3 font-bold text-indigo-700">{g.buy_qty}</td>
                    <td className="px-4 py-3 font-bold text-rose-600">{g.clear_qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>}
      </>}
      </>}
    </div>
  );
}

const THEME_ACTION_STYLE = {
  ...DESIGN_ACTION_STYLE,
  design_only: { label: "In design", cls: "bg-sky-50 text-sky-700 border-sky-200" },
};

const THEME_SOURCE_LABEL = {
  tagged: { text: "Saved tag", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  collection: { text: "From Collection text", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  design_pattern: { text: "Design & Pattern theme", cls: "bg-violet-50 text-violet-700 border-violet-200" },
};

function DesignThemesView() {
  const [historyYears, setHistoryYears] = useState(2);
  const [goodTopPct, setGoodTopPct] = useState(30);
  const [maxDeclinePct, setMaxDeclinePct] = useState(50);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [openTheme, setOpenTheme] = useState("");
  const [editKey, setEditKey] = useState("");
  const [editValue, setEditValue] = useState("");
  const [brief, setBrief] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams({ history_years: historyYears, good_top_pct: goodTopPct, max_decline_pct: maxDeclinePct });
      setData(await faFetch(`/api/forecast-analytics/design-themes/raphaaa?${params}`));
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [historyYears, goodTopPct, maxDeclinePct]);

  useEffect(() => { load(); }, [load]);

  const themes = data?.themes || [];
  const themeNames = themes.map((t) => t.theme).filter((name) => name !== "No theme");
  const summary = data?.summary || {};
  const visibleRows = React.useMemo(
    () => (data?.rows || []).filter((row) => !openTheme || row.theme === openTheme),
    [data, openTheme],
  );

  const tagDesigns = async (designNos, themeName) => {
    setBusy(true); setError(null); setNotice("");
    try {
      const result = await faFetch("/api/forecast-analytics/design-themes/raphaaa/tag", {
        method: "POST", body: JSON.stringify({ design_nos: designNos, theme_name: themeName }),
      });
      const extras = [];
      if (result.designs_without_tech_pack) extras.push(`${result.designs_without_tech_pack} design(s) have no tech pack, so they were not tagged`);
      if (result.skipped_design_pattern_linked?.length) extras.push(`${result.skipped_design_pattern_linked.length} tech pack(s) belong to a Design & Pattern theme and were left as they are`);
      setNotice([result.message, ...extras].join(". ") + ".");
      setEditKey(""); setEditValue("");
      await load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const createBrief = async (event) => {
    event.preventDefault();
    setBusy(true); setError(null); setNotice("");
    try {
      const result = await faFetch("/api/design-pattern/projects", {
        method: "POST",
        body: JSON.stringify({
          style_name: brief.style_name,
          theme: brief.theme === "No theme" ? "" : brief.theme,
          planned_quantity: Number(brief.planned_quantity) || 0,
          description: brief.description,
        }),
      });
      setNotice(`${result.message} Find it under Design & Pattern → Design Projects.`);
      setBrief(null);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{notice}</div>}
      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h4 className="text-base font-black text-slate-900">Theme planning — themes, designs and what to make next</h4>
            <p className="mt-1 text-sm text-slate-600">Every Design No. grouped by its theme, with sales, stitched and unstitched stock, and its tech pack — so you can see which themes need stitching, buying, clearing, or a tech pack released to Production.</p>
            <p className="mt-2 rounded-lg bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800">A design's theme comes from its tech pack (a saved theme tag, or its Collection text). Designs with no tech pack are under "No theme" — nothing is guessed. Same good-seller rules as Design Performance.</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600">Years shown
              <select value={historyYears} onChange={(e) => setHistoryYears(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">Good seller = top
              <select value={goodTopPct} onChange={(e) => setGoodTopPct(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[10, 20, 30, 40, 50, 100].map((value) => <option key={value} value={value}>{value}%</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">Unless it fell more than
              <select value={maxDeclinePct} onChange={(e) => setMaxDeclinePct(Number(e.target.value))} className="mt-1 block rounded-lg border px-2.5 py-2 text-sm">
                {[20, 30, 50, 75, 100].map((value) => <option key={value} value={value}>{value}%</option>)}
              </select>
            </label>
            <button onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"><RefreshCw size={14} />{loading ? "Calculating…" : "Recalculate"}</button>
          </div>
        </div>
      </div>

      {brief && (
        <form onSubmit={createBrief} className="fa-panel space-y-3 border-2 border-indigo-200 p-5">
          <div>
            <h4 className="text-sm font-black text-slate-900">New design for “{brief.theme}”</h4>
            <p className="mt-1 text-xs text-slate-500">Creates a design project (status: Idea) in Design &amp; Pattern with this theme filled in. The Design No. is generated for you. Needs Design &amp; Pattern access.</p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-xs font-bold text-slate-600 md:col-span-2">Style name *
              <input required value={brief.style_name} onChange={(e) => setBrief({ ...brief, style_name: e.target.value })} placeholder="e.g. Cable-knit cardigan" className="mt-1 block w-full rounded-lg border px-3 py-2 text-sm" />
            </label>
            <label className="text-xs font-bold text-slate-600">Planned quantity
              <input type="number" min="0" value={brief.planned_quantity} onChange={(e) => setBrief({ ...brief, planned_quantity: e.target.value })} className="mt-1 block w-full rounded-lg border px-3 py-2 text-sm" />
            </label>
          </div>
          <label className="block text-xs font-bold text-slate-600">Notes for the designer
            <textarea value={brief.description} onChange={(e) => setBrief({ ...brief, description: e.target.value })} rows={2} placeholder="What's missing in this theme? Which colours, fabrics or price point?" className="mt-1 block w-full rounded-lg border px-3 py-2 text-sm" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60">{busy ? "Creating…" : "Create design project"}</button>
            <button type="button" onClick={() => setBrief(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600">Cancel</button>
          </div>
        </form>
      )}

      {data && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Themes" value={summary.themes?.toLocaleString("en-IN")} />
          <StatTile label="Designs without a theme" value={summary.designs_without_theme?.toLocaleString("en-IN")} tone="amber" />
          <StatTile label="In design, not stocked yet" value={summary.in_design_only?.toLocaleString("en-IN")} />
          <StatTile label="Pieces to stitch / buy" value={`${(summary.stitch_pcs || 0).toLocaleString("en-IN")} / ${(summary.buy_qty || 0).toLocaleString("en-IN")}`} tone="emerald" />
        </div>

        <div className="fa-panel overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4"><h4 className="text-sm font-black text-slate-900">Themes</h4><p className="mt-1 text-xs text-slate-500">Click a theme to see its designs below. Themes needing the most action are first. “Save tag” stores the theme on those tech packs so it no longer depends on Collection wording.</p></div>
          <div className="max-h-[420px] overflow-auto">
            <table className="min-w-[1250px] w-full text-xs">
              <thead className="sticky top-0 z-10"><tr>
                {["Theme", "Designs", "Good sellers", "In design only", "Sold (latest year)", "Stitched", "Unstitched", "Stitch", "Buy / make", "Tech packs (rel / not / none)", "Next step", ""].map((h, i) => <th key={`${h}-${i}`} className="whitespace-nowrap px-3 py-3 text-left font-black uppercase">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {!themes.length ? <tr><td colSpan={12} className="px-4 py-10 text-center text-slate-400">{loading ? "Calculating…" : "No designs found."}</td></tr> : themes.map((t) => (
                  <tr key={t.theme} onClick={() => setOpenTheme(openTheme === t.theme ? "" : t.theme)} className={`cursor-pointer ${openTheme === t.theme ? "bg-indigo-50" : "hover:bg-slate-50"}`}>
                    <td className="px-3 py-3 font-black text-slate-900">{t.theme}</td>
                    <td className="px-3 py-3">{t.designs}</td>
                    <td className="px-3 py-3">{t.good_designs}</td>
                    <td className="px-3 py-3">{t.design_only || "—"}</td>
                    <td className="px-3 py-3">{Number(t.latest_qty).toLocaleString("en-IN")}</td>
                    <td className="px-3 py-3">{Number(t.stitched_total).toLocaleString("en-IN")}</td>
                    <td className="px-3 py-3">{Number(t.unstitched_pcs).toLocaleString("en-IN")}</td>
                    <td className="px-3 py-3 font-bold text-teal-700">{t.stitch_qty || "—"}</td>
                    <td className="px-3 py-3 font-bold text-indigo-700">{t.buy_qty || "—"}</td>
                    <td className="px-3 py-3">{t.tech_pack_counts?.Released} / {t.tech_pack_counts?.["Not released"]} / {t.tech_pack_counts?.Missing}</td>
                    <td className="px-3 py-3"><ul className="max-w-[320px] space-y-0.5 text-[11px] leading-4 text-slate-600">{(t.next_steps || []).map((step) => <li key={step}>{step}</li>)}</ul></td>
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-col items-start gap-1.5">
                        {t.theme !== "No theme" && t.untagged_designs?.length > 0 && (
                          <button type="button" disabled={busy} onClick={() => tagDesigns(t.untagged_designs, t.theme)} className="whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-800 disabled:opacity-60">Save tag ({t.untagged_designs.length})</button>
                        )}
                        <button type="button" onClick={() => setBrief({ theme: t.theme, style_name: "", planned_quantity: "", description: "" })} className="whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700">New design</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="fa-panel overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div><h4 className="text-sm font-black text-slate-900">{openTheme ? `Designs in ${openTheme}` : "All designs"}</h4><p className="mt-1 text-xs text-slate-500">{visibleRows.length.toLocaleString("en-IN")} design(s). "In design" means it has a tech pack but no sales or stock under that Design No. yet. Only designs with a tech pack can be given a theme.</p></div>
            {openTheme && <button type="button" onClick={() => setOpenTheme("")} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600">All themes</button>}
          </div>
          <div className="max-h-[520px] overflow-auto">
            <table className="min-w-[1100px] w-full text-xs">
              <thead className="sticky top-0 z-10"><tr>
                {["Design", "Theme", "Sold (latest year)", "Trend", "Stitched (fresh / aged)", "Unstitched", "Need", "Tech pack", "Action"].map((h) => <th key={h} className="whitespace-nowrap px-3 py-3 text-left font-black uppercase">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {!visibleRows.length ? <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">No designs in this theme.</td></tr> : visibleRows.map((row) => {
                  const style = THEME_ACTION_STYLE[row.action] || THEME_ACTION_STYLE.none;
                  const source = THEME_SOURCE_LABEL[row.theme_source];
                  const canEdit = Boolean(row.tech_pack_no) && row.theme_source !== "design_pattern";
                  return (
                    <tr key={row.design_key}>
                      <td className="px-3 py-3"><p className="max-w-[220px] font-bold text-slate-900">{row.design_no}{row.name ? ` · ${row.name}` : ""}</p><p className="mt-0.5 text-[10px] text-slate-500">{[row.division, row.section, row.department].filter(Boolean).join(" / ")}</p></td>
                      <td className="px-3 py-3">
                        {editKey === row.design_key ? (
                          <div className="flex min-w-[190px] flex-col gap-1.5">
                            <select value={themeNames.includes(editValue) ? editValue : ""} onChange={(e) => setEditValue(e.target.value)} className="rounded-lg border px-2 py-1.5 text-xs">
                              <option value="">Pick an existing theme…</option>
                              {themeNames.map((name) => <option key={name} value={name}>{name}</option>)}
                            </select>
                            <input value={editValue} onChange={(e) => setEditValue(e.target.value)} placeholder="…or type a new theme" className="rounded-lg border px-2 py-1.5 text-xs" />
                            <div className="flex gap-1.5">
                              <button type="button" disabled={busy} onClick={() => tagDesigns([row.design_no], editValue)} className="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-bold text-white disabled:opacity-60">{editValue.trim() ? "Save" : "Clear tag"}</button>
                              <button type="button" onClick={() => { setEditKey(""); setEditValue(""); }} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-bold text-slate-600">Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-slate-800">{row.theme}</p>
                            {source && <span className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${source.cls}`}>{source.text}</span>}
                            {canEdit && <button type="button" onClick={() => { setEditKey(row.design_key); setEditValue(row.theme === "No theme" ? "" : row.theme); }} className="mt-1 block text-[11px] font-bold text-indigo-600 underline">Change theme</button>}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3">{Number(row.latest_qty || 0).toLocaleString("en-IN")}</td>
                      <td className="px-3 py-3">{row.in_design_only ? "—" : row.trend}{row.growth_pct != null && !row.in_design_only && <span className="ml-1 text-[10px] text-slate-400">{row.growth_pct > 0 ? "+" : ""}{row.growth_pct}%</span>}</td>
                      <td className="px-3 py-3">{row.stitched_fresh} / {row.stitched_aged}</td>
                      <td className="px-3 py-3 font-bold">{row.unstitched_pcs}</td>
                      <td className="px-3 py-3 font-bold text-indigo-700">{row.need_qty}</td>
                      <td className="px-3 py-3"><span className={`rounded-full border px-2 py-1 text-[10px] font-black ${TECH_PACK_STYLE[row.tech_pack_label] || TECH_PACK_STYLE.Missing}`}>{row.tech_pack_label || "Missing"}</span>{row.tech_pack_no && <span className="mt-1 block font-mono text-[10px] text-slate-500">{row.tech_pack_no}{row.tech_pack_version ? ` · ${row.tech_pack_version}` : ""}</span>}</td>
                      <td className="px-3 py-3"><span className={`rounded-full border px-2 py-1 text-[10px] font-black ${style.cls}`}>{style.label}</span><p className="mt-1 max-w-[260px] text-[10px] leading-4 text-slate-500">{row.reason}</p>{row.tech_pack_hint && <p className="mt-1 max-w-[260px] text-[10px] font-semibold leading-4 text-indigo-600">{row.tech_pack_hint}</p>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </>}
    </div>
  );
}

function PurchasePlanView({ raphaaaMode = false }) {
  return raphaaaMode ? <RaphaaaPurchasePlanView /> : <GenericPurchasePlanView />;
}

const formatMoney = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function aggregatePlanVendors(lines) {
  const grouped = new Map();
  lines.forEach((line) => {
    const key = line.vendor_name || "Vendor unavailable";
    const row = grouped.get(key) || { vendor_name: key, units_sold: 0, net_sales: 0, discount_amount: 0, final_purchase_qty: 0, estimated_purchase_amount: 0 };
    row.units_sold += Object.values(line.quantities_by_period || {}).reduce((sum, value) => sum + Number(value || 0), 0);
    row.net_sales += Number(line.net_sales || 0);
    row.discount_amount += Number(line.discount_amount || 0);
    row.final_purchase_qty += Number(line.final_purchase_qty || 0);
    row.estimated_purchase_amount += Number(line.estimated_purchase_amount || 0);
    grouped.set(key, row);
  });
  return [...grouped.values()];
}

function aggregateRaphaaaVendors(lines) {
  const grouped = new Map();
  lines.forEach((line) => {
    const key = line.vendor_name || "Vendor unavailable";
    const row = grouped.get(key) || {
      vendor_name: key,
      product_count: 0,
      unlinked_product_count: 0,
      units_sold: 0,
      gross_sales: 0,
      discount_amount: 0,
      net_sales: 0,
      final_purchase_qty: 0,
      estimated_purchase_amount: 0,
      top_product: "Unavailable",
      top_product_net_sales: -1,
    };
    const units = Object.values(line.quantities_by_period || {})
      .reduce((sum, value) => sum + Number(value || 0), 0);
    const netSales = Number(line.net_sales || 0);
    row.product_count += 1;
    row.unlinked_product_count += line.vendor_linked ? 0 : 1;
    row.units_sold += units;
    row.gross_sales += Number(line.gross_sales || 0);
    row.discount_amount += Number(line.discount_amount || 0);
    row.net_sales += netSales;
    row.final_purchase_qty += Number(line.final_purchase_qty || 0);
    row.estimated_purchase_amount += Number(line.estimated_purchase_amount || 0);
    if (netSales > row.top_product_net_sales) {
      row.top_product = line.design_no ? `${line.name} (Design ${line.design_no})` : (line.name || line.sku || line.barcode || "Unavailable");
      row.top_product_net_sales = netSales;
    }
    grouped.set(key, row);
  });
  return [...grouped.values()].map((row) => ({
    ...row,
    top_product_net_sales: Math.max(0, row.top_product_net_sales),
    discount_rate: row.gross_sales > 0 ? (row.discount_amount / row.gross_sales) * 100 : 0,
  }));
}

function downloadPurchasePlan(lines, periods) {
  const headers = ["Product", "Division", "Section", "Department", "Design No.", "SKU", "Barcode", "Vendor", ...periods.map((p) => `${p.label} units`), "Peak units", "PQ before stock", "Current stock", "Fresh stock", "Aged stock", "Aged stock avg months", "50% stock credit", "Final purchase qty", "Unit cost", "Purchase amount", "Gross sales", "Discount", "Net sales", "Promotion", "Confidence", "Cost source"];
  const values = lines.map((line) => [
    line.name, line.division, line.section, line.department, line.design_no, line.sku, line.barcode, line.vendor_name,
    ...periods.map((p) => line.quantities_by_period?.[p.key] || 0),
    line.historical_peak_qty, line.purchase_qty_before_stock, line.current_stock_qty,
    line.fresh_stock_qty, line.aged_stock_qty, line.aged_avg_months ?? "",
    line.stock_credit_qty, line.final_purchase_qty, line.unit_cost,
    line.estimated_purchase_amount, line.gross_sales, line.discount_amount,
    line.net_sales, line.promotion, line.confidence, line.cost_source,
  ]);
  const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [headers, ...values].map((row) => row.map(escape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "raphaaa-purchase-plan.csv"; link.click();
  URL.revokeObjectURL(url);
}

function downloadAgeingClearance(rows) {
  const headers = ["Product", "Design No.", "Barcode", "Vendor", "Fresh stock", "Aged stock", "Aged stock avg months"];
  const values = rows.map((row) => [
    row.name, row.design_no, row.barcode, row.vendor_name || "Unavailable",
    row.fresh_stock_qty, row.aged_stock_qty, row.aged_avg_months ?? "",
  ]);
  const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [headers, ...values].map((row) => row.map(escape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "raphaaa-ageing-clearance.csv"; link.click();
  URL.revokeObjectURL(url);
}

function StatTile({ label, value, tone = "slate" }) {
  const tones = {
    slate: "text-slate-900",
    emerald: "text-emerald-700",
    rose: "text-rose-700",
    amber: "text-amber-700",
  };
  return (
    <div className="fa-stat-card p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={`mt-1 text-xl font-black ${tones[tone] || tones.slate}`}>{value}</p>
    </div>
  );
}

function RowErrorsTable({ kind, rows }) {
  const flagged = rows.filter((r) => r.errors && r.errors.length);
  const shown = (flagged.length ? flagged : rows).slice(0, 25);
  if (!shown.length) return null;
  return (
    <div className="fa-panel overflow-hidden">
      <div className="border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-slate-500">
        {flagged.length ? `${flagged.length} row(s) with problems` : "Sample of parsed rows"}
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              {["Row", kind === "stock" ? "Item / barcode" : "Bill No.", kind === "stock" ? "Warehouse + stores" : "Store / qty", "Issues"].map((h) => (
                <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r) => (
              <tr key={r.row_no}>
                <td className="px-4 py-2.5 font-mono text-xs text-slate-400">{r.row_no}</td>
                <td className="px-4 py-2.5 font-semibold text-slate-800">
                  {kind === "stock" ? (r.product || r.barcode || r.item_code || "—") : (r.bill_no || "—")}
                  <span className="ml-1 block font-mono text-[11px] font-normal text-slate-400">{r.barcode || r.item_code}</span>
                </td>
                <td className="px-4 py-2.5 text-xs text-slate-600">
                  {kind === "stock"
                    ? Object.entries(r.allocation || {}).map(([loc, q]) => `${loc}: ${q}`).join("  ·  ")
                    : `${r.store || "—"}  ·  qty ${r.bill_qty ?? 0}`}
                </td>
                <td className="px-4 py-2.5">
                  {r.errors && r.errors.length
                    ? <span className="text-xs font-semibold text-rose-600">{r.errors.join(" ")}</span>
                    : <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600"><CheckCircle2 size={12} /> ok</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ImportPanel({ kind, title, blurb, onCommitted }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);

  const reset = () => { setFile(null); setPreview(null); setResult(null); setError(null); };

  const onPick = async (e) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked) return;
    setError(null); setResult(null); setPreview(null); setFile(picked); setLoading(true);
    try {
      setPreview(await faUpload(`/api/forecast-analytics/data-hub/${kind}/preview`, picked));
    } catch (err) {
      setError(err.message); setFile(null);
    } finally {
      setLoading(false);
    }
  };

  const commit = async () => {
    if (!file) return;
    const msg = kind === "stock"
      ? "Commit this stock snapshot? It sets central (HQ warehouse) + per-store on-hand quantities for every matched product. Items not in the file are left untouched."
      : "Commit these sales? Historical bills are added for forecasting and missing products are created in the catalogue. Stock levels are not changed.";
    if (!window.confirm(msg)) return;
    setCommitting(true); setError(null);
    try {
      const r = await faUpload(`/api/forecast-analytics/data-hub/${kind}/commit`, file, { confirm: "true" });
      setResult(r); setPreview(null); setFile(null);
      onCommitted?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setCommitting(false);
    }
  };

  const s = preview?.summary;
  const canCommit = Boolean(preview) && (s?.valid_count ?? 0) > 0 && !committing;

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />

      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><FileSpreadsheet size={15} className="text-indigo-600" /> {title}</h4>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">{blurb}</p>
          </div>
          <button
            type="button"
            onClick={() => faDownload(`/api/forecast-analytics/data-hub/template/${kind}`, `raphaa-${kind}-template.csv`).catch((e) => setError(e.message))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            <Download size={13} /> Template
          </button>
        </div>

        <label className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 px-4 py-8 text-center transition hover:bg-indigo-50">
          <UploadCloud className="h-7 w-7 text-indigo-500" />
          <span className="text-sm font-semibold text-slate-700">{file ? file.name : "Choose a .xlsx / .xls / .csv file"}</span>
          <span className="text-xs text-slate-400">{loading ? "Validating…" : "Nothing is written until you press Commit"}</span>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={onPick} disabled={loading || committing} className="hidden" />
        </label>
      </div>

      {preview && (
        <>
          <div className={`grid gap-4 sm:grid-cols-2 ${kind === "stock" ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
            <StatTile label={kind === "stock" ? "Rows / products" : "Rows in file"} value={kind === "stock" ? `${preview.rows?.length ?? 0} → ${s?.products_in_snapshot ?? 0}` : (s?.row_count ?? 0)} />
            <StatTile label={kind === "stock" ? "Ready to write" : "Ready to import"} value={s?.valid_count ?? 0} tone="emerald" />
            <StatTile label="Will be skipped" value={s?.invalid_count ?? 0} tone={s?.invalid_count ? "rose" : "slate"} />
            {kind === "stock"
              ? <StatTile label="Matched via category" value={s?.resolved_via_category ?? 0} tone="amber" />
              : <StatTile label="New products to create" value={s?.new_products ?? 0} tone={s?.new_products ? "amber" : "slate"} />}
            {kind === "stock" && <StatTile label="New products (never sold)" value={s?.new_products_from_stock ?? 0} tone={s?.new_products_from_stock ? "amber" : "slate"} />}
          </div>

          {kind === "stock" && (s?.catalogue_size ?? 0) === 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800">
              ⚠ No products in the catalogue yet. A row with a barcode can create a product with an automatically generated RMS SKU; import the sales file too so items that already sold keep their real history.
            </div>
          )}

          {kind === "stock" && preview?.sales_since_last_upload?.checked && preview.sales_since_last_upload.units_sold_since > 0 && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-800">
              ⚠ {preview.sales_since_last_upload.units_sold_since.toLocaleString("en-IN")} unit(s) across {preview.sales_since_last_upload.products_sold_since} product(s) were sold since the last stock upload
              {preview.sales_since_last_upload.since ? ` (${new Date(preview.sales_since_last_upload.since).toLocaleString("en-IN")})` : ""}.
              {" "}Committing this file <b>replaces</b> the stock quantity outright — if this file doesn't already account for those sales, their effect on the stock count will be erased.
            </div>
          )}

          {kind === "stock" && preview?.stale_snapshots?.checked && preview.stale_snapshots.stale_count > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800">
              ⚠ {preview.stale_snapshots.stale_count} location(s) in this file have an older "Date as on" than what's already live — these will be <b>skipped automatically</b> on Commit, not overwritten, so a newer stock count isn't replaced by an older one.
              {preview.stale_snapshots.sample.length > 0 && (
                <ul className="mt-1.5 list-disc list-inside space-y-0.5 font-normal">
                  {preview.stale_snapshots.sample.slice(0, 5).map((s, i) => (
                    <li key={i}>{s.product_name} ({s.barcode}) at {s.location}: file says {s.file_date}, current is {s.current_date}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {kind === "stock" && s?.location_totals && (
            <div className="fa-panel p-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">
                Quantity that will be set per location (Ageing rows summed)
                {s.file_format && <span className="ml-2 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">{s.file_format} format</span>}
              </p>
              <div className="flex flex-wrap gap-2">
                {Object.entries(s.location_totals).map(([loc, qty]) => (
                  <span key={loc} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-600">{loc}: <b className="text-slate-900">{qty}</b></span>
                ))}
              </div>
              {s.location_map && Object.keys(s.location_map).length > 0 && (
                <div className="mt-3 border-t border-slate-100 pt-3">
                  <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">Locations found in the file</p>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(s.location_map).map(([raw, mapped]) => (
                      <span key={raw} className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${mapped ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
                        {raw} {mapped ? `→ ${mapped}` : "→ not matched independently"}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {kind === "sales" && (
            <div className="fa-panel p-4 text-xs font-semibold text-slate-500">
              {s?.bill_count ?? 0} distinct bill(s) · {s?.new_products ?? 0} new product(s) will be added to the catalogue · stock levels are not affected
            </div>
          )}

          {kind === "stock" && (s?.error_breakdown?.length ?? 0) > 0 && (
            <div className="fa-panel p-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Why rows are being skipped, grouped</p>
              <div className="space-y-1.5">
                {s.error_breakdown.map((b) => (
                  <div key={b.reason} className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
                    <span className="text-amber-900">{b.reason}</span>
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-800">{b.row_count} row(s)</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <RowErrorsTable kind={kind} rows={preview.rows || []} />
          {preview.truncated && <p className="text-xs text-slate-400">Preview shows the first {(preview.rows || []).length} rows — all rows in the file are validated and committed.</p>}

          <div className="flex items-center gap-3">
            <button
              onClick={commit}
              disabled={!canCommit}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <CheckCircle2 size={15} /> {committing ? "Committing…" : `Commit ${s?.valid_count ?? 0} row(s)`}
            </button>
            <button onClick={reset} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
          </div>
        </>
      )}

      {result && (
        <div className="fa-panel border-l-4 border-emerald-400 p-5">
          <h4 className="flex items-center gap-2 text-sm font-bold text-emerald-800"><CheckCircle2 size={15} /> Import committed</h4>
          <div className="mt-2 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
            {kind === "stock" ? (
              <>
                <p>Rows applied: <b className="text-slate-900">{result.rows_applied}</b></p>
                <p>Location writes: <b className="text-slate-900">{result.locations_written}</b></p>
                <p>Rows skipped: <b className="text-slate-900">{result.rows_skipped}</b></p>
                <p>New products created: <b className="text-slate-900">{result.products_created_count ?? 0}</b></p>
                <p>Batch: <span className="font-mono">{result.batch_id?.slice(0, 12)}</span></p>
              </>
            ) : (
              <>
                <p>Bills inserted: <b className="text-slate-900">{result.bills_inserted}</b></p>
                <p>Line items: <b className="text-slate-900">{result.line_items}</b></p>
                <p>Products created: <b className="text-slate-900">{result.products_created}</b></p>
                <p>Duplicate bills skipped: <b className="text-slate-900">{result.duplicate_bills_skipped}</b></p>
                <p>Rows skipped: <b className="text-slate-900">{result.rows_skipped}</b></p>
              </>
            )}
          </div>
          <p className="mt-3 text-xs text-slate-400">You can undo this run from the History tab.</p>
        </div>
      )}
    </div>
  );
}

function UnstitchedImportPanel({ onCommitted }) {
  const [file, setFile] = useState(null);
  const [fabricBasis, setFabricBasis] = useState("total");
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);

  const reset = () => { setFile(null); setPreview(null); setResult(null); setError(null); };

  const onPick = async (e) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked) return;
    setError(null); setResult(null); setPreview(null); setFile(picked); setLoading(true);
    try {
      setPreview(await faUpload("/api/forecast-analytics/data-hub/unstitched/preview", picked, { fabric_basis: fabricBasis }));
    } catch (err) {
      setError(err.message); setFile(null);
    } finally {
      setLoading(false);
    }
  };

  const commit = async () => {
    if (!file) return;
    if (!window.confirm("Commit this unstitched stock? Each Design No. is set to the PCS in this file (an absolute snapshot) — designs left out of the file keep their current pieces.")) return;
    setCommitting(true); setError(null);
    try {
      const r = await faUpload("/api/forecast-analytics/data-hub/unstitched/commit", file, { confirm: "true", fabric_basis: fabricBasis });
      setResult(r); setPreview(null); setFile(null);
      onCommitted?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setCommitting(false);
    }
  };

  const s = preview?.summary;
  const goodRows = (preview?.rows || []).filter((r) => !r.errors?.length);
  const badRows = (preview?.rows || []).filter((r) => r.errors?.length);
  const canCommit = Boolean(preview) && goodRows.length > 0 && !committing;

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />

      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Scissors size={15} className="text-indigo-600" /> Unstitched / cut pieces waiting to be stitched</h4>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">One row per Design No.: Design No., Department, Description, PCS, Fabric Consume. Rows for the same design are added together. This never touches products, inventory or sellable stock — it only feeds Design Performance and Hybrid Production's "Send to stitch".</p>
          </div>
          <button
            type="button"
            onClick={() => faDownload("/api/forecast-analytics/data-hub/template/unstitched", "raphaa-unstitched-template.csv").catch((e) => setError(e.message))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            <Download size={13} /> Template
          </button>
        </div>

        <label className="mt-4 block text-xs font-bold text-slate-600">Fabric Consume in the file is
          <select value={fabricBasis} onChange={(e) => setFabricBasis(e.target.value)} className="mt-1 block w-full max-w-sm rounded-lg border px-2.5 py-2 text-sm sm:inline-block sm:w-auto">
            <option value="total">The total for that row's PCS</option>
            <option value="per_piece">The amount for one piece</option>
          </select>
        </label>

        <label className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 px-4 py-8 text-center transition hover:bg-indigo-50">
          <UploadCloud className="h-7 w-7 text-indigo-500" />
          <span className="text-sm font-semibold text-slate-700">{file ? file.name : "Choose a .xlsx / .xls / .csv file"}</span>
          <span className="text-xs text-slate-400">{loading ? "Validating…" : "Nothing is written until you press Commit"}</span>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={onPick} disabled={loading || committing} className="hidden" />
        </label>
      </div>

      {preview && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile label="Designs" value={s?.designs ?? 0} />
            <StatTile label="Total pieces" value={Number(s?.total_pcs || 0).toLocaleString("en-IN")} tone="emerald" />
            <StatTile label="Total fabric" value={formatUnitTotals(s?.fabric_by_unit)} />
            <StatTile label="Rows with problems" value={s?.error_rows ?? 0} tone={s?.error_rows ? "rose" : "slate"} />
          </div>
          {s?.designs_not_in_catalogue > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800">
              ⚠ {s.designs_not_in_catalogue} design(s) don't match any Design No. already in the product catalogue yet — they'll still be stored and matched once a matching product exists.
            </div>
          )}
          {s?.designs_without_tech_pack > 0 && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs font-semibold text-sky-800">
              ℹ {s.designs_without_tech_pack} design(s) have no tech pack in Design &amp; Pattern yet. They can still be imported, but can't be sent to stitching until a tech pack is created and released to Production.
            </div>
          )}
          {s?.unit_mismatch_designs > 0 && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-800">
              ⚠ {s.unit_mismatch_designs} design(s) have Fabric Consume in more than one unit (e.g. some rows in KG, others in MTR) — check those rows below; the stored total mixes units and won't be meaningful until fixed.
            </div>
          )}

          <div className="fa-panel overflow-hidden">
            <div className="border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              {badRows.length ? `${badRows.length} row(s) with problems` : "Sample of parsed designs"}
            </div>
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-sm">
                <thead><tr>{["Design No.", "Department", "PCS", "Fabric total", "Unit", "Fabric / pc", "In catalogue", "Tech pack", "Issues"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {(badRows.length ? badRows : goodRows).slice(0, 25).map((r, index) => (
                    <tr key={r.design_key || r.row_no || index}>
                      <td className="px-4 py-2.5 font-semibold text-slate-800">{r.design_no || "—"}</td>
                      <td className="px-4 py-2.5 text-slate-600">{r.department || "—"}</td>
                      <td className="px-4 py-2.5 font-mono">{r.pcs ?? "—"}</td>
                      <td className="px-4 py-2.5 font-mono">{r.fabric_total ?? "—"}</td>
                      <td className="px-4 py-2.5">{r.unit_mismatch ? <span className="font-bold text-rose-600">Mixed!</span> : (r.fabric_unit || "—")}</td>
                      <td className="px-4 py-2.5 font-mono">{r.fabric_per_piece ?? "—"}</td>
                      <td className="px-4 py-2.5">{r.in_catalogue == null ? "—" : r.in_catalogue ? <span className="text-emerald-600">Yes</span> : <span className="text-amber-600">Not yet</span>}</td>
                      <td className="px-4 py-2.5 text-xs">{r.tech_pack_label == null ? "—" : <span className={r.tech_pack_label === "Released" ? "font-semibold text-emerald-600" : r.tech_pack_label === "Not released" ? "font-semibold text-amber-600" : "text-slate-400"}>{r.tech_pack_label}{r.tech_pack_no ? ` · ${r.tech_pack_no}` : ""}</span>}</td>
                      <td className="px-4 py-2.5">
                        {r.errors && r.errors.length
                          ? <span className="text-xs font-semibold text-rose-600">{r.errors.join(" ")}</span>
                          : <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600"><CheckCircle2 size={12} /> ok</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {preview.truncated && <p className="text-xs text-slate-400">Preview shows the first rows only — every design in the file is validated and committed.</p>}

          <div className="flex items-center gap-3">
            <button
              onClick={commit}
              disabled={!canCommit}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <CheckCircle2 size={15} /> {committing ? "Committing…" : `Commit ${goodRows.length} design(s)`}
            </button>
            <button onClick={reset} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
          </div>
        </>
      )}

      {result && (
        <div className="fa-panel border-l-4 border-emerald-400 p-5">
          <h4 className="flex items-center gap-2 text-sm font-bold text-emerald-800"><CheckCircle2 size={15} /> Import committed</h4>
          <div className="mt-2 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
            <p>Designs applied: <b className="text-slate-900">{result.rows_applied}</b></p>
            <p>Total pieces: <b className="text-slate-900">{result.total_pcs}</b></p>
            <p>Total fabric: <b className="text-slate-900">{formatUnitTotals(result.fabric_by_unit)}</b></p>
            <p>Rows skipped: <b className="text-slate-900">{result.rows_skipped}</b></p>
            <p>Batch: <span className="font-mono">{result.batch_id?.slice(0, 12)}</span></p>
          </div>
          <p className="mt-3 text-xs text-slate-400">You can undo this run from the History tab.</p>
        </div>
      )}
    </div>
  );
}

function downloadImportHistory(rows) {
  const headers = ["When", "Type", "File", "File URL", "By", "Batch ID", "Products / Bills applied", "Line items", "Products created", "Rows skipped", "Duplicate bills skipped", "Status", "Rolled back at"];
  const values = rows.map((row) => [
    row.created_at ? new Date(row.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "",
    row.kind,
    row.file_name || "",
    row.file_url || "",
    row.created_by_name || "",
    row.batch_id || "",
    row.kind === "stock" ? (row.rows_applied ?? 0) : (row.bills_inserted ?? 0),
    row.line_items ?? "",
    row.products_created_count ?? 0,
    row.rows_skipped ?? 0,
    row.duplicate_bills_skipped ?? 0,
    row.rolled_back ? "Rolled back" : "Active",
    row.rolled_back_at ? new Date(row.rolled_back_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "",
  ]);
  const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const csv = [headers, ...values].map((row) => row.map(escape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = "raphaaa-data-hub-import-history.csv"; link.click();
  URL.revokeObjectURL(url);
}

function ImportHistory({ refreshKey }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");

  const load = useCallback(() => {
    setLoading(true); setError(null);
    faFetch("/api/forecast-analytics/data-hub/imports")
      .then((r) => setRows(r.imports || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const rollback = async (batchId) => {
    if (!window.confirm("Roll back this import? Stock lines are restored to their previous values; imported bills are deleted, along with any products that import created (unless stock has since been written against them).")) return;
    setBusyId(batchId); setError(null);
    try {
      await faFetch(`/api/forecast-analytics/data-hub/imports/${batchId}/rollback`, { method: "POST" });
      load();
    } catch (e) { setError(e.message); } finally { setBusyId(""); }
  };

  const remove = async (batchId) => {
    if (!window.confirm("Delete this history entry? It has already been rolled back, so no stock or sales data is affected — only the log line is removed.")) return;
    setBusyId(batchId); setError(null);
    try {
      await faFetch(`/api/forecast-analytics/data-hub/imports/${batchId}`, { method: "DELETE" });
      load();
    } catch (e) { setError(e.message); } finally { setBusyId(""); }
  };

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="fa-panel flex items-center justify-between p-5">
        <div>
          <h4 className="text-sm font-bold text-slate-900">Import history</h4>
          <p className="mt-0.5 text-xs text-slate-500">Every committed stock / sales import, newest first. Rollback is exact — it only touches rows this batch still owns. A rolled-back entry can then be deleted from the log.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => downloadImportHistory(rows)} disabled={!rows.length} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"><Download size={13} /> Download CSV</button>
          <button onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><RefreshCw size={13} /> Refresh</button>
        </div>
      </div>

      <div className="fa-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>{["When", "Type", "File", "By", "Result", "Skipped", "Status", ""].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">Loading…</td></tr>
                : rows.length === 0 ? <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">No imports committed yet.</td></tr>
                : rows.map((row) => (
                  <tr key={row.batch_id}>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{row.created_at ? new Date(row.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—"}</td>
                    <td className="px-4 py-2.5"><span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${row.kind === "stock" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : row.kind === "unstitched" ? "border-teal-200 bg-teal-50 text-teal-700" : "border-blue-200 bg-blue-50 text-blue-700"}`}>{row.kind}</span></td>
                    <td className="px-4 py-2.5 max-w-[220px] truncate text-xs" title={row.file_url ? `Download ${row.file_name}` : row.file_name}>
                      {row.file_url ? (
                        <a href={row.file_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-indigo-700 hover:underline">
                          <Download size={12} className="shrink-0" /> {row.file_name || "Download"}
                        </a>
                      ) : (
                        <span className="text-slate-600">{row.file_name || "—"}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">{row.created_by_name || "—"}</td>
                    <td className="px-4 py-2.5 text-xs font-semibold text-slate-800">
                      {row.kind === "stock"
                        ? `${row.rows_applied ?? 0} products`
                        : row.kind === "unstitched"
                        ? `${row.rows_applied ?? 0} designs`
                        : `${row.bills_inserted ?? 0} bills · ${row.line_items ?? 0} lines${row.products_created_count ? ` · +${row.products_created_count} products` : ""}`}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">{(row.rows_skipped ?? 0) + (row.duplicate_bills_skipped ?? 0)}</td>
                    <td className="px-4 py-2.5">
                      {row.rolled_back
                        ? <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-400"><XCircle size={12} /> rolled back</span>
                        : <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600"><CheckCircle2 size={12} /> active</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {row.rolled_back ? (
                        <button
                          onClick={() => remove(row.batch_id)}
                          disabled={busyId === row.batch_id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-60"
                        >
                          <Trash2 size={12} /> {busyId === row.batch_id ? "Deleting…" : "Delete"}
                        </button>
                      ) : (
                        <button
                          onClick={() => rollback(row.batch_id)}
                          disabled={busyId === row.batch_id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                        >
                          <Undo2 size={12} /> {busyId === row.batch_id ? "Rolling back…" : "Roll back"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ProductCleanupView() {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);

  // GST backfill — a separate flow from the name/metadata cleanup above:
  // a barcode created purely from the Stock file (no tax column of its
  // own) borrows a real tax rate from that barcode's own past sales
  // history at creation time. If Stock was uploaded before Sales ever
  // existed, there was nothing to borrow yet, so it got stuck at 0% GST
  // forever — uploading Sales afterward never goes back and fixes an
  // already-created product. This is the one-time catch-up for that gap.
  const [gstPreview, setGstPreview] = useState(null);
  const [gstError, setGstError] = useState(null);
  const [gstLoading, setGstLoading] = useState(true);
  const [gstApplying, setGstApplying] = useState(false);
  const [gstResult, setGstResult] = useState(null);

  const loadGst = useCallback(() => {
    setGstLoading(true); setGstError(null);
    faFetch("/api/forecast-analytics/data-hub/products/gst-backfill/preview")
      .then(setGstPreview)
      .catch((e) => setGstError(e.message))
      .finally(() => setGstLoading(false));
  }, []);

  const applyGstBackfill = async () => {
    if (!window.confirm("Backfill GST for products that have a real tax rate in their own past sales history? Products with no sales history at all will be left untouched and still need a manual GST entry.")) return;
    setGstApplying(true); setGstError(null); setGstResult(null);
    try {
      const response = await faFetch("/api/forecast-analytics/data-hub/products/gst-backfill/apply", {
        method: "POST", body: JSON.stringify({ confirm: true }),
      });
      setGstResult(response);
      loadGst();
      loadGstRule();
    } catch (e) { setGstError(e.message); } finally { setGstApplying(false); }
  };

  // GST rule backfill — for whatever's left after the sales-history
  // backfill above: a barcode with literally no sales anywhere has
  // nothing to borrow, so this applies the tenant's own stated rule
  // instead (Section/Department containing "Fabric" -> 5%; else MRP
  // under Rs 2,500 -> 5%, Rs 2,500+ -> 18%). Only ever touches products
  // still at 0% GST.
  const [gstRulePreview, setGstRulePreview] = useState(null);
  const [gstRuleError, setGstRuleError] = useState(null);
  const [gstRuleLoading, setGstRuleLoading] = useState(true);
  const [gstRuleApplying, setGstRuleApplying] = useState(false);
  const [gstRuleResult, setGstRuleResult] = useState(null);

  const loadGstRule = useCallback(() => {
    setGstRuleLoading(true); setGstRuleError(null);
    faFetch("/api/forecast-analytics/data-hub/products/gst-rule-backfill/preview")
      .then(setGstRulePreview)
      .catch((e) => setGstRuleError(e.message))
      .finally(() => setGstRuleLoading(false));
  }, []);

  const applyGstRuleBackfill = async () => {
    if (!window.confirm("Apply the GST rule (Fabric sections -> 5%; else MRP under Rs 2,500 -> 5%, Rs 2,500+ -> 18%) to every product still at 0% GST?")) return;
    setGstRuleApplying(true); setGstRuleError(null); setGstRuleResult(null);
    try {
      const response = await faFetch("/api/forecast-analytics/data-hub/products/gst-rule-backfill/apply", {
        method: "POST", body: JSON.stringify({ confirm: true }),
      });
      setGstRuleResult(response);
      loadGstRule();
      loadGst();
    } catch (e) { setGstRuleError(e.message); } finally { setGstRuleApplying(false); }
  };

  const load = useCallback(() => {
    setLoading(true); setError(null);
    faFetch("/api/forecast-analytics/data-hub/products/enrichment/preview")
      .then(setPreview)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); loadGst(); loadGstRule(); }, [load, loadGst, loadGstRule]);

  const apply = async () => {
    if (!window.confirm("Apply these Raphaaa Product Master improvements? Original imported names will be preserved. Historical bills, stock quantities, barcodes and prices will not change.")) return;
    setApplying(true); setError(null); setResult(null);
    try {
      const response = await faFetch("/api/forecast-analytics/data-hub/products/enrichment/apply", {
        method: "POST", body: JSON.stringify({ confirm: true }),
      });
      setResult(response);
      load();
    } catch (e) { setError(e.message); } finally { setApplying(false); }
  };

  const summary = preview?.summary || {};
  const rows = preview?.rows || [];

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />

      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-3xl">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><CheckCircle2 size={15} className="text-indigo-600" /> 3 · Product cleanup</h4>
            <p className="mt-1 text-xs leading-5 text-slate-500">Raphaaa-only cleanup for products created by Sales History imports. It converts code-only names such as F/S into readable names using Section, Department, type and Design No.; copies Brand, Style and Size from Category 2–5; and preserves the original imported name for audit.</p>
            <p className="mt-2 text-xs font-semibold text-amber-700">Vendor names remain visible as imported supplier references. They stay marked Unlinked until the vendor is registered and approved—this cleanup never creates a false vendor relationship.</p>
          </div>
          <button onClick={load} disabled={loading || applying} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"><RefreshCw size={13} /> Refresh preview</button>
        </div>
      </div>

      {loading ? <div className="fa-panel p-8 text-center text-sm text-slate-400">Checking imported products…</div> : preview && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatTile label="Imported products" value={summary.imported_products ?? 0} />
            <StatTile label="Names to fix" value={summary.names_to_fix ?? 0} tone={summary.names_to_fix ? "amber" : "emerald"} />
            <StatTile label="Brands available" value={summary.brands_available_from_hierarchy ?? 0} tone="emerald" />
            <StatTile label="Vendors unlinked" value={summary.vendors_unlinked ?? 0} tone={summary.vendors_unlinked ? "amber" : "emerald"} />
            <StatTile label="Missing HSN" value={summary.missing_hsn ?? 0} tone={summary.missing_hsn ? "rose" : "emerald"} />
            <StatTile label="Missing GST" value={summary.missing_gst ?? 0} tone={summary.missing_gst ? "rose" : "emerald"} />
          </div>

          <div className="fa-panel overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-3 text-xs font-bold uppercase tracking-wide text-slate-500">Proposed Product Master changes</div>
            <div className="max-h-[32rem] overflow-auto">
              <table className="w-full text-sm">
                <thead><tr>{["Barcode / SKU", "Current name", "Proposed display name", "Classification", "Vendor", "Quality status"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.length === 0 ? <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No imported products found.</td></tr> : rows.map((row) => (
                    <tr key={row.product_id}>
                      <td className="px-4 py-2.5"><span className="block font-mono text-xs text-slate-700">{row.barcode || "—"}</span><span className="text-[10px] text-slate-400">{row.sku || "No SKU"}</span></td>
                      <td className="px-4 py-2.5 font-semibold text-slate-600">{row.current_name || "—"}</td>
                      <td className="px-4 py-2.5 font-bold text-slate-900">{row.proposed_name}{row.name_will_change && <span className="ml-2 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">will update</span>}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{[row.division, row.section, row.department, row.design_no, row.style, row.product_type, row.size].filter(Boolean).join(" / ") || "—"}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{row.vendor_name || "—"}{row.vendor_name && !row.vendor_linked && <span className="mt-1 block font-bold text-amber-600">Imported · Unlinked</span>}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">{row.remaining_issues?.length ? row.remaining_issues.map((issue) => issue.replaceAll("_", " ")).join(" · ") : <span className="font-bold text-emerald-600">Ready</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {preview.truncated && <p className="text-xs text-slate-400">The preview is limited to the first {rows.length} products; Apply processes every Raphaaa Data Hub product.</p>}
          <button onClick={apply} disabled={applying || !rows.length} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"><CheckCircle2 size={15} /> {applying ? "Applying…" : `Apply cleanup to ${summary.imported_products ?? 0} products`}</button>
        </>
      )}

      {result && <div className="fa-panel border-l-4 border-emerald-400 p-5 text-sm text-emerald-800"><b>Cleanup applied.</b> {result.product_names_fixed} product name(s) fixed and {result.products_updated} Product Master record(s) enriched. {result.stock_descriptions_synced > 0 && <>{result.stock_descriptions_synced} stock record(s) were refreshed so HQ Admin&apos;s Store-wise Inventory shows the same name — no re-import needed. </>}Stock quantities, barcodes and prices were not changed.</div>}

      <ErrorBanner message={gstError} />

      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-3xl">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><CheckCircle2 size={15} className="text-indigo-600" /> GST backfill</h4>
            <p className="mt-1 text-xs leading-5 text-slate-500">Fixes products stuck at 0% GST because they were created from the Stock file before any Sales history existed to borrow a real tax rate from. Looks up each affected barcode&apos;s own past sales and applies the real rate found there — a barcode with no sales history at all is left untouched and still needs a manual GST entry.</p>
          </div>
          <button onClick={loadGst} disabled={gstLoading || gstApplying} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"><RefreshCw size={13} /> Refresh</button>
        </div>
      </div>

      {gstLoading ? <div className="fa-panel p-8 text-center text-sm text-slate-400">Checking 0% GST products…</div> : gstPreview && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatTile label="Products at 0% GST" value={gstPreview.zero_gst_products ?? 0} tone={gstPreview.zero_gst_products ? "rose" : "emerald"} />
            <StatTile label="Fixable from sales history" value={gstPreview.fixable_from_sales_history ?? 0} tone={gstPreview.fixable_from_sales_history ? "amber" : "emerald"} />
            <StatTile label="No sales history at all" value={gstPreview.still_no_sales_history ?? 0} />
          </div>

          {gstPreview.rows?.length > 0 && (
            <div className="fa-panel overflow-hidden">
              <div className="border-b border-slate-100 px-5 py-3 text-xs font-bold uppercase tracking-wide text-slate-500">Will be fixed</div>
              <div className="max-h-[24rem] overflow-auto">
                <table className="w-full text-sm">
                  <thead><tr>{["Barcode / SKU", "Product", "Current GST", "Found GST (from sales)"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {gstPreview.rows.map((row) => (
                      <tr key={row.product_id}>
                        <td className="px-4 py-2.5"><span className="block font-mono text-xs text-slate-700">{row.barcode || "—"}</span><span className="text-[10px] text-slate-400">{row.sku || "No SKU"}</span></td>
                        <td className="px-4 py-2.5 font-semibold text-slate-700">{row.product_name || "—"}</td>
                        <td className="px-4 py-2.5 text-rose-600 font-bold">0%</td>
                        <td className="px-4 py-2.5 text-emerald-700 font-bold">{row.found_gst_rate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <button onClick={applyGstBackfill} disabled={gstApplying || !gstPreview.fixable_from_sales_history} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"><CheckCircle2 size={15} /> {gstApplying ? "Applying…" : `Backfill GST for ${gstPreview.fixable_from_sales_history ?? 0} products`}</button>
        </>
      )}

      {gstResult && <div className="fa-panel border-l-4 border-emerald-400 p-5 text-sm text-emerald-800"><b>GST backfill applied.</b> {gstResult.products_fixed} product(s) fixed from their own sales history. {gstResult.products_still_zero > 0 && <>{gstResult.products_still_zero} product(s) have no sales history at all and still need a manual GST entry.</>}</div>}

      <ErrorBanner message={gstRuleError} />

      <div className="fa-panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-3xl">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900"><CheckCircle2 size={15} className="text-indigo-600" /> GST rule fix (no sales history)</h4>
            <p className="mt-1 text-xs leading-5 text-slate-500">For products still at 0% GST with no sales history anywhere to borrow a rate from. Applies the agreed rule: Section/Department containing &quot;Fabric&quot; → 5%. Otherwise, MRP under ₹2,500 → 5%, ₹2,500 and above → 18%. Only products still at 0% GST are affected — anything already fixed is left alone.</p>
          </div>
          <button onClick={loadGstRule} disabled={gstRuleLoading || gstRuleApplying} className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"><RefreshCw size={13} /> Refresh</button>
        </div>
      </div>

      {gstRuleLoading ? <div className="fa-panel p-8 text-center text-sm text-slate-400">Checking 0% GST products…</div> : gstRulePreview && (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <StatTile label="Total at 0% GST" value={gstRulePreview.total_zero_gst ?? 0} tone={gstRulePreview.total_zero_gst ? "rose" : "emerald"} />
            <StatTile label="Fabric → 5%" value={gstRulePreview.buckets?.fabric?.count ?? 0} />
            <StatTile label={`Under ₹2,500 → 5%`} value={gstRulePreview.buckets?.low_mrp?.count ?? 0} />
            <StatTile label={`₹2,500+ → 18%`} value={gstRulePreview.buckets?.high_mrp?.count ?? 0} />
          </div>

          {["fabric", "low_mrp", "high_mrp"].map((bucket) => {
            const b = gstRulePreview.buckets?.[bucket];
            if (!b?.sample?.length) return null;
            const titles = { fabric: `Fabric → ${b.rate}%`, low_mrp: `${b.condition} → ${b.rate}%`, high_mrp: `${b.condition} → ${b.rate}%` };
            return (
              <div key={bucket} className="fa-panel overflow-hidden">
                <div className="border-b border-slate-100 px-5 py-3 text-xs font-bold uppercase tracking-wide text-slate-500">{titles[bucket]} — sample ({b.count} total)</div>
                <div className="max-h-[16rem] overflow-auto">
                  <table className="w-full text-sm">
                    <thead><tr>{["Barcode", "Product", "Section / Department", "MRP", "Will be set to"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left font-bold uppercase">{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {b.sample.map((row) => (
                        <tr key={row.barcode}>
                          <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{row.barcode || "—"}</td>
                          <td className="px-4 py-2.5 font-semibold text-slate-700">{row.product_name || "—"}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-500">{[row.section, row.department].filter(Boolean).join(" / ") || "—"}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">₹{row.mrp}</td>
                          <td className="px-4 py-2.5 font-bold text-emerald-700">{row.will_be_set_to}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          <button onClick={applyGstRuleBackfill} disabled={gstRuleApplying || !gstRulePreview.total_zero_gst} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50"><CheckCircle2 size={15} /> {gstRuleApplying ? "Applying…" : `Apply rule to ${gstRulePreview.total_zero_gst ?? 0} products`}</button>
        </>
      )}

      {gstRuleResult && <div className="fa-panel border-l-4 border-emerald-400 p-5 text-sm text-emerald-800"><b>GST rule applied.</b> {gstRuleResult.fabric_set_to_5pct} fabric product(s) set to 5%, {gstRuleResult.low_mrp_set_to_5pct} under-₹2,500 product(s) set to 5%, {gstRuleResult.high_mrp_set_to_18pct} product(s) ₹2,500+ set to 18%. {gstRuleResult.products_updated} total updated.</div>}
    </div>
  );
}

const IMPORT_TABS = [
  { id: "sales", label: "1 · Sales history" },
  { id: "stock", label: "2 · Stock snapshot" },
  { id: "history", label: "History" },
];

function DataImportView({ enrichmentEnabled = false, unstitchedEnabled = false }) {
  const [tab, setTab] = useState("sales");
  const [historyKey, setHistoryKey] = useState(0);
  const bumpHistory = () => setHistoryKey((k) => k + 1);
  const importTabs = [
    IMPORT_TABS[0], IMPORT_TABS[1],
    ...(enrichmentEnabled ? [{ id: "cleanup", label: "3 · Product cleanup" }] : []),
    ...(unstitchedEnabled ? [{ id: "unstitched", label: "Unstitched stock" }] : []),
    IMPORT_TABS[2],
  ];

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-[22px] border border-slate-200 bg-gradient-to-br from-indigo-950 via-violet-900 to-fuchsia-900 px-6 py-6 text-white shadow-[0_16px_35px_rgba(15,23,42,.14)] sm:px-8">
        <p className="text-[11px] font-bold uppercase tracking-[.18em] text-indigo-200">Sales &amp; Stock Data Hub</p>
        <h3 className="mt-1 text-xl font-bold">Import spreadsheet exports into RMS</h3>
        <p className="mt-1 text-sm text-indigo-100/75">Upload → review the preview → commit. Do <b>sales first</b> (it also builds the product catalogue), then the stock snapshot. Sales load historical bills for forecasting; stock sets central (HQ warehouse) + per-store on-hand. Finance, GST and POS are never touched.</p>
      </section>

      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        {importTabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-4 py-2 text-sm font-bold transition ${tab === t.id ? "bg-indigo-600 text-white shadow" : "text-slate-600 hover:bg-slate-50"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "sales" && (
        <ImportPanel
          kind="sales"
          title="1 · Historical POS sales"
          blurb="One row per bill line: Bill Date, Bill No., Store, Barcode and Bill Qty are required. Bills are grouped by Bill No. and dated from Bill Date. Any barcode not in the catalogue is created as a product from Description / Division / Section / Department / Cat-1 / Vendor / Std Rate / RSP / MRP — this is also what lets the stock file match. Multi-sheet workbooks import in full — every data tab is combined and cover / filter / summary tabs are skipped. Re-uploading the same bill numbers is a no-op."
          onCommitted={bumpHistory}
        />
      )}
      {tab === "stock" && (
        <ImportPanel
          kind="stock"
          title="2 · Physical stock count"
          blurb="Two layouts are auto-detected: wide (WAREHOUSE + one column per store) or long (a Locname / Source Site column plus CLOSING_QTY, one row per product per site — rows are summed per location). Matching uses ITEM_CODE / BARCODE first; failing that, DIVISION / SECTION / DEPARTMENT / VENDOR / CATEGORY1-5, and when that maps to more than one product the row's RSP / MRP picks one (CATEGORY6 = Ageing is ignored). WAREHOUSE / a warehouse Locname → Raphaaa HQ / central. Multi-sheet workbooks import in full — cover / filter / summary tabs are skipped. Quantities are set as an absolute snapshot; products absent from the file keep their current stock. Locname and Source Site are checked independently; conflicting locations, duplicate rows and conflicting product details are skipped. Source rows and location-specific rates are retained with the stock snapshot."
          onCommitted={bumpHistory}
        />
      )}
      {tab === "cleanup" && enrichmentEnabled && <ProductCleanupView />}
      {tab === "unstitched" && unstitchedEnabled && <UnstitchedImportPanel onCommitted={bumpHistory} />}
      {tab === "history" && <ImportHistory refreshKey={historyKey} />}
    </div>
  );
}

export default function ForecastAnalytics() {
  const hasForecastTab = makeStaffTabChecker("Forecast & Analytics", FORECAST_TAB_IDS);

  const [activeSection, setActiveSection] = useState(() => {
    // A narrowed staff login that doesn't have "dashboard" would otherwise
    // land on it and immediately see the "not available" page -- start them
    // on the first tab they actually have instead.
    const staffForecastTabs = getStaffTabsFor("Forecast & Analytics", FORECAST_TAB_IDS);
    if (staffForecastTabs.length > 0 && !staffForecastTabs.includes("dashboard")) {
      return staffForecastTabs[0];
    }
    return "dashboard";
  });
  const [dataHubEnabled, setDataHubEnabled] = useState(false);
  const [productEnrichmentEnabled, setProductEnrichmentEnabled] = useState(false);
  const [unstitchedImportEnabled, setUnstitchedImportEnabled] = useState(false);
  const [dataHubTenantId, setDataHubTenantId] = useState("");
  const navigate = useNavigate();
  const isCitimart = getTenantId() === "citimart";
  const isStoreWorkspace = getAdminScope() !== "hq";
  const workspaceName = isStoreWorkspace ? (getStoreName() || "Store workspace") : "Head office workspace";
  const adminName = getAdminName() || "Analytics Administrator";
  const handleLogout = () => logoutOrReturnToDepartmentSelector();

  useEffect(() => {
    faFetch("/api/forecast-analytics/data-hub/status")
      .then((r) => {
        setDataHubEnabled(Boolean(r.enabled));
        setProductEnrichmentEnabled(Boolean(r.product_enrichment_enabled));
        setUnstitchedImportEnabled(Boolean(r.unstitched_import_enabled));
        setDataHubTenantId(r.tenant_id || "");
      })
      .catch(() => { setDataHubEnabled(false); setProductEnrichmentEnabled(false); setUnstitchedImportEnabled(false); });
  }, []);

  let menu = dataHubEnabled
    ? [
        ...MENU,
        ...(productEnrichmentEnabled ? [{ id: "design-performance", label: "Design Performance", icon: Scissors }] : []),
        ...(productEnrichmentEnabled ? [{ id: "design-themes", label: "Theme Planning", icon: Layers }] : []),
        { id: "store-value", label: "Store Stock Value", icon: Warehouse },
        { id: "import", label: "Data Import", icon: UploadCloud },
      ]
    : MENU;
  // Citimart doesn't use the generic Data Import above (that's gated to
  // raphaaa tenants) -- it has its own isolated Data Hub page. Linked in as
  // an extra nav item here, outside the MENU/activeSection system, since
  // it's a separate route (/citimart-data-hub), not a section of this page.
  if (productEnrichmentEnabled) {
    menu = [...menu.slice(0, 3), { id: "vendor-sales", label: "Vendor Sales Ranking", icon: BarChart3 }, ...menu.slice(3)];
  }
  if (isCitimart) {
    menu = [...menu, { id: "citimart-data-hub", label: "Citimart Data Hub", icon: UploadCloud }, { id: "citimart-inventory", label: "Store-wise Inventory", icon: Warehouse }];
  }
  menu = menu.filter((item) => hasForecastTab(item.id));
  const activeLabel = activeSection === "settings" ? "Settings" : (menu.find((item) => item.id === activeSection)?.label || "Overview");

  const renderContent = () => {
    if (activeSection !== "settings" && !hasForecastTab(activeSection)) {
      return <StaffNoAccess label={FORECAST_TAB_LABELS[activeSection] || activeSection} />;
    }
    switch (activeSection) {
      case "dashboard": return <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      case "demand": return <DemandForecastView raphaaaMode={productEnrichmentEnabled} />;
      case "vendors": return <VendorRankingView raphaaaMode={productEnrichmentEnabled} citimartMode={isCitimart} />;
      case "purchase": return <PurchasePlanView raphaaaMode={productEnrichmentEnabled} />;
      case "alerts": return <AlertsView raphaaaMode={productEnrichmentEnabled} />;
      case "stockgap": return <ForecastStockGapView />;
      case "stockgap-upload": return <ForecastDataUploadView />;
      case "settings": return <AdminSettings departmentMode />;
      case "vendor-sales": return productEnrichmentEnabled ? <VendorSalesRankingView /> : <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      case "design-performance": return productEnrichmentEnabled ? <DesignPerformanceView /> : <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      case "design-themes": return productEnrichmentEnabled ? <DesignThemesView /> : <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      case "store-value": return dataHubEnabled ? <StoreStockValueView /> : <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      case "import": return dataHubEnabled ? <DataImportView enrichmentEnabled={productEnrichmentEnabled} unstitchedEnabled={unstitchedImportEnabled} /> : <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      case "citimart-data-hub": return isCitimart ? <CitimartDataHub /> : <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      case "citimart-inventory": return isCitimart ? <CitimartStoreInventory /> : <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
      default: return <DashboardView onNavigate={setActiveSection} raphaaaMode={productEnrichmentEnabled} />;
    }
  };

  return (
    <div className="fa-workspace flex">
      <style>{FA_UI_STYLES}</style>
      <aside className="fa-sidebar sticky top-0 flex h-screen shrink-0 flex-col p-4 text-white">
        <div className="fa-brand rounded-2xl p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-300 to-fuchsia-500 text-lg font-black text-slate-950 shadow-lg shadow-indigo-950/20">FA</div>
            <div className="fa-brand-copy min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[.18em] text-indigo-200">RMS analytics</p>
              <h1 className="truncate text-lg font-bold">Forecast & Analytics</h1>
            </div>
          </div>
          <div className="fa-sidebar-note mt-4 rounded-xl border border-white/10 bg-slate-950/20 px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-[.16em] text-slate-300">Signed in as</p>
            <p className="mt-1 truncate text-sm font-semibold">{adminName}</p>
            <p className="mt-0.5 truncate text-xs text-indigo-100/75">{workspaceName}</p>
            {dataHubTenantId && <p className="mt-0.5 truncate font-mono text-[10px] text-indigo-200/60">Tenant: {dataHubTenantId}</p>}
          </div>
        </div>

        <nav className="mt-6 flex-1 space-y-1.5 overflow-y-auto pr-1">
          <p className="fa-sidebar-note px-3 pb-2 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">Workspace</p>
          {menu.map(({ id, label, icon, external }) => (
            <button
              key={id}
              onClick={() => (external ? navigate(external) : setActiveSection(id))}
              className={`fa-nav-item flex w-full items-center rounded-xl px-3.5 py-3 text-left text-sm font-semibold transition-all ${activeSection === id ? "fa-nav-item-active" : ""}`}
            >
              {React.createElement(icon, { className: "mr-3 h-[18px] w-[18px] shrink-0" })}
              <span className="fa-nav-label">{label}</span>
            </button>
          ))}
        </nav>

        <div className="mt-4 space-y-1.5 border-t border-white/10 pt-4">
          <button
            onClick={() => setActiveSection("settings")}
            className={`fa-nav-item flex w-full items-center rounded-xl px-3.5 py-3 text-left text-sm font-semibold transition-all ${activeSection === "settings" ? "fa-nav-item-active" : ""}`}
          >
            <Settings className="mr-3 h-[18px] w-[18px] shrink-0" /> <span className="fa-nav-label">Settings</span>
          </button>
          <button onClick={handleLogout} className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-3 text-sm font-bold text-slate-100 transition hover:bg-rose-500/20 hover:text-white">
            <LogOut className="h-4 w-4" /> <span className="fa-nav-label">Log out</span>
          </button>
        </div>
      </aside>

      <main className="fa-content min-h-screen flex-1">
        <header className="fa-header sticky top-0 z-10 flex min-h-[92px] items-center justify-between gap-5 px-6 py-4 lg:px-9">
          <div>
            <div className="mb-1 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.16em] text-indigo-700">
              <span>Forecast & Analytics</span><span className="h-1 w-1 rounded-full bg-indigo-500" /><span>{isStoreWorkspace ? "Store scoped" : "HQ oversight"}</span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">{activeLabel}</h2>
            <p className="mt-0.5 text-sm text-slate-500">Demand forecasting, vendor ranking and budget-constrained purchase planning from your real sales and order history.</p>
          </div>
          <div className="flex items-center gap-3">
            <InternalNotificationBell />
            <InternalChatPanel />
          </div>
        </header>
        <div className="mx-auto w-full max-w-[1540px] p-5 sm:p-7 lg:p-9"><SectionButtonGuide id={activeSection} isCitimart={isCitimart} raphaaaMode={productEnrichmentEnabled} />{renderContent()}</div>
      </main>
    </div>
  );
}
