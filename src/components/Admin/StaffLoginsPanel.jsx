import { API_BASE_URL as APP_API_URL } from "../../config/api.js";

import React, { useEffect, useState, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  X, UserPlus, Trash2, Lock, Unlock, KeyRound, Users2, Store as StoreIcon,
  ShoppingCart, Package, Truck, ClipboardList, FileBox, ArrowLeftRight,
  FileText, Contact, Wallet, UsersRound, BarChart3, Check, Sparkles,
  Factory, Briefcase, Megaphone, Heart, Palette, Pencil, Tag,
} from "lucide-react";
import toast from "react-hot-toast";
import { DEPT_PATH_MAP } from "../../utils/authRedirect.js";

const API = APP_API_URL;

// Every department a staff login could plausibly be pointed at after
// sign-in -- same canonical map the real admin login already redirects
// with (authRedirect.js), minus the HQ-only entries that make no sense
// for a store-locked staff account.
const STAFF_DEPARTMENTS = Object.keys(DEPT_PATH_MAP).filter((d) => !["HQ", "IT", "Store Owner", "Vendor"].includes(d));

const api = async (path, opts = {}) => {
  const token = localStorage.getItem("admin_token") || "";
  const res = await fetch(`${API}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Request failed");
  return data;
};

// The EXACT same permission ids/grouping as the Add Admin form
// (Hqadminmanagement.jsx's own `PERMISSIONS` array) -- every tab across
// every department that a full admin account can be given is selectable
// here too, since a staff login is just a narrower, store-locked version
// of the same taxonomy. Keep this in sync with that file if a tab is
// ever added or renamed there.
const PERMISSION_GROUPS = [
  {
    label: "Store Floor",
    tone: "emerald",
    items: [
      { id: "cashier", label: "Cashier / POS", icon: ShoppingCart },
      { id: "store_stock", label: "Store Stock", icon: Package },
      { id: "sales", label: "Sales Reports", icon: BarChart3 },
    ],
  },
  {
    label: "Operations",
    tone: "indigo",
    items: [
      { id: "inventory", label: "Inventory", icon: FileBox },
      { id: "purchase_orders", label: "Purchase Orders", icon: Truck },
      { id: "grn", label: "GRN / Receiving", icon: ClipboardList },
      { id: "grc", label: "GRC", icon: FileText },
      { id: "vendors", label: "Vendors", icon: Contact },
      { id: "stock_allocation", label: "Stock Allocation", icon: Package },
      { id: "stock_transfer", label: "Stock Transfer", icon: ArrowLeftRight },
      { id: "job_work", label: "Production & Job Work", icon: Factory },
      { id: "mbuyer", label: "Merchandiser Buyer", icon: Briefcase },
      // Tenant-wide, not store-scoped like everything else here — same two
      // permissions as Hqadminmanagement.jsx's PERMISSIONS array. Only ever
      // selectable here if the admin CREATING this staff login already
      // holds the permission themselves (PermissionPicker's allowedPermissions
      // filter below already enforces that; nothing extra needed here).
      { id: "discount_manager", label: "Discount Manager (ALL stores)", icon: Tag },
      { id: "promotions_manager", label: "Promotions (ALL stores)", icon: Tag },
    ],
  },
  {
    label: "Admin",
    tone: "amber",
    items: [
      { id: "hr", label: "HR", icon: UsersRound },
      { id: "finance", label: "Finance", icon: Wallet },
      { id: "logistics", label: "Logistics", icon: Truck },
      { id: "reports", label: "Reports", icon: BarChart3 },
      { id: "user_management", label: "User Management", icon: Users2 },
      { id: "assign_tasks", label: "Assign Tasks to Team", icon: ClipboardList },
    ],
  },
  {
    label: "Growth",
    tone: "violet",
    items: [
      { id: "marketing", label: "Marketing", icon: Megaphone },
      { id: "customer_crm", label: "Customer CRM", icon: Heart },
      { id: "visual_merchandising", label: "Visual Merchandising", icon: Palette },
    ],
  },
];
const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.items);

// Finer-grained than the single department-wide flag in PERMISSION_GROUPS
// above, which only grants (or withholds) the WHOLE department. Each entry
// here is a department name whose own dashboard can be narrowed down to
// specific sub-tabs -- shown only once that department is selected; leaving
// all of a department's own tabs unticked means "every tab" (today's
// behaviour, unchanged). A department with no entry in this map (e.g.
// Logistics, Third Party) has nothing to narrow -- its single PERMISSION_GROUPS
// flag already is the whole dashboard.
//
// Inventory ids are the exact sidebar keys InventoryManagementSidebar.jsx
// already uses (e.g. "stock.storeStock") -- see InventoryManagement.jsx's
// hasInventoryTab(). Customer CRM ids match Hqadminmanagement.jsx's own
// CRM_TAB_PERMISSIONS array and customer_crm_routes.py's CRM_TAB_PERMISSIONS
// dict -- same convention, same enforcement point, just reused here so a
// staff login's department is also narrowable, not only a full admin's.
const DEPARTMENT_TAB_PERMISSIONS = {
  "Inventory": [
    { id: "dashboard.summary", label: "Stock Summary Overview", desc: "The Dashboard landing page — stock KPIs and quick links. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "dashboard.aging", label: "Expiry & Aging Items", desc: "Products nearing/past expiry, tracked from GRN inward records. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "stock.storeStock", label: "Store Stock", desc: "View/adjust the stock quantities physically held at this staff's store." },
    { id: "stock.ledger", label: "Stock Ledger / Movement", desc: "View stock movement history. Read-only — there's no write action to gate here." },
    { id: "stock.adjustment", label: "Stock Adjustment", desc: "Create manual stock adjustments (damage, correction, write-off, etc.)." },
    { id: "stock.stockTake", label: "Stock Take", desc: "Run physical stock-count sessions — start, scan items, import counts, post or cancel." },
    { id: "stock.transfer", label: "Stock Transfer", desc: "Dispatch, receive, and edit stock transfers — Central to store, store back to Central, and store-to-store." },
    { id: "grn.grc", label: "Goods Return Challan (GRC)", desc: "Create, approve, or reject Goods Return Challans for stock sent back to a vendor." },
    { id: "grn.grn", label: "Goods Receipt Note (GRN)", desc: "Create, post, or cancel Goods Receipt Notes when stock arrives from a vendor." },
    { id: "grn.supplierReturn", label: "Supplier Return Register", desc: "Create and track supplier return dispatches." },
    { id: "reports.salesReport", label: "Sales Report", desc: "The same detailed Sales Report the Admin side has — bill-level and line-level sales, filters, and Excel/PDF export. HQ-scoped only — never shown to a store-scoped login regardless of this tick." },
    { id: "stock.currentList", label: "Central Stock List", desc: "Add/edit products, generate barcodes, reprice items — the full catalogue tool. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "stock.allocation", label: "Stock Allocation", desc: "Central vs. store stock summary views and item-level comparison across stores — also unlocks the Store Allocation Overview page, which reuses this same data. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "reports.hierarchySales", label: "Division/Section Sales Report", desc: "RSP, qty sold, net sale and qty left rolled up by division/section/department, with Excel/PDF export. HQ-scoped only — never shown to a store-scoped login regardless of this tick." },
    { id: "stock.reorderLevel", label: "Reorder Level Setup", desc: "Set per-product reorder thresholds. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "stock.damagedReturned", label: "Damaged / Returned Stock", desc: "Log and track damaged or returned stock. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "reports.valuation", label: "Stock Valuation Report", desc: "Stock-on-hand valued at cost/MRP across the tenant. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "reports.itemAging", label: "Item Aging Report", desc: "How long stock has sat unsold, by item. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "reports.dailyMovement", label: "Daily Stock Movement", desc: "Day-by-day stock-in/stock-out activity. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "reports.warehouseWise", label: "Warehouse Wise Stock", desc: "Stock broken down by warehouse/store location. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "reports.poGrnVariance", label: "PO vs GRN Variance", desc: "Compares what was ordered against what was actually received. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
    { id: "reports.stockVarianceTrend", label: "Stock Variance Trend", desc: "Trend of stock-take variances over time. HQ-scoped only — a store-scoped login never sees this regardless of this tick." },
  ],
  // Merchandiser Buyer ids are the exact sidebar/render-switch keys
  // mbuyer.jsx and Sidedbar.jsx already use (e.g. "quick-order") -- see
  // mbuyer.jsx's hasTab(). Same convention as Inventory above.
  "Merchandiser Buyer": [
    { id: "dashboard", label: "Dashboard", desc: "Buyer's overview — key numbers and quick links for the day." },
    { id: "vendorlist", label: "Vendor List", desc: "Browse and compare the vendor directory for sourcing decisions." },
    { id: "retailer-whatsapp", label: "WhatsApp", desc: "Connect and message vendors/retailers over WhatsApp from inside RMS." },
    { id: "quick-order", label: "Quick Order", desc: "Raise a fast purchase request straight from the catalogue." },
    { id: "fabric-purchasing", label: "Fabric Purchasing", desc: "Plan and place fabric/raw-material purchase orders." },
    { id: "purchase-plan", label: "Purchase Plan", desc: "Build and review the season's purchase plan against budget." },
    { id: "purchase-invoice", label: "Purchase Invoice", desc: "View and manage purchase invoices raised against vendors." },
    { id: "task-list", label: "Task List", desc: "Track buying-related tasks and their status." },
    { id: "check-list", label: "Check List", desc: "Run through standard buying checklists before sign-off." },
    { id: "reports", label: "Reports", desc: "Standard buyer reporting views." },
    { id: "settings", label: "Settings", desc: "This login's own buyer-workspace settings." },
    { id: "gr-update-return", label: "GR Update / Return", desc: "Update goods-receipt status or process a return to a vendor." },
    { id: "next-plan", label: "Next Plan", desc: "Plan the next buying cycle ahead of time." },
    { id: "debit-note", label: "Debit Note", desc: "Raise and track debit notes issued to vendors." },
    { id: "order-details", label: "Order Details", desc: "Look up the full detail of a placed purchase order." },
    { id: "order-items", label: "Order Items", desc: "Item/amount/size/qty/colour/fabric breakdown per order." },
    { id: "sample-or-real", label: "Sample or Real", desc: "Track payment status for sample vs. real production runs." },
    { id: "open-po-tracker", label: "Open PO Tracker", desc: "Live view of purchase orders still open/pending." },
    { id: "vendor-performance", label: "Vendor Performance", desc: "Compare vendors on delivery, quality and reliability." },
    { id: "budget-otb", label: "Budget & OTB", desc: "Track open-to-buy budget against actual commitments." },
    { id: "delivery-tracking", label: "Delivery Tracking", desc: "Track inbound vendor shipments and expected delivery dates." },
    { id: "reorder-alerts", label: "Reorder Alerts", desc: "See items flagged for reorder before they run out." },
    { id: "buyers-calendar", label: "Buyer's Calendar", desc: "Calendar of buying deadlines and key dates." },
    { id: "variance-log", label: "Variance & Override Log", desc: "Audit trail of manual overrides and plan variances." },
  ],
  "Customer CRM": [
    { id: "crm_customers", label: "Customers", desc: "View and edit customer profiles." },
    { id: "crm_followups", label: "Follow-ups", desc: "Create and track customer follow-up tasks." },
    { id: "crm_feedback", label: "Feedback", desc: "Log and review customer feedback." },
    { id: "crm_segments", label: "Segments", desc: "Manage customer segments for targeting." },
    { id: "crm_lucky_draw", label: "Lucky Draw", desc: "Run and manage lucky draw campaigns." },
    { id: "crm_coupons", label: "Coupons", desc: "Create and manage customer coupons." },
  ],
  // Matches CASHIER_TAB_IDS in Cashier.jsx exactly. __support/__settings are
  // never gated there, same convention as Inventory's non-gated support/settings.
  "Cashier": [
    { id: "dashboard", label: "Dashboard", desc: "Store-wide sales numbers and KPIs." },
    { id: "pointOfSale", label: "Point of Sale", desc: "Ring up sales at the counter." },
    { id: "customer", label: "Customer", desc: "Look up and manage customer profiles from the counter." },
    { id: "finance", label: "Finance", desc: "Cash drawer, settlements, and finance records for this store." },
    { id: "reports", label: "Reports", desc: "Sales and shift reports for this store." },
    { id: "pointOfSale.voidAuth", label: "Void Bill Authorization", desc: "Lets this login self-approve voiding a same-day bill (re-entering their own password) without needing an HQ admin's password at the counter. Not a tab — a capability only, for stores with no separate manager account." },
    { id: "pointOfSale.supervisorAccess", label: "Supervisor Access", desc: "Grants Dashboard, Finance and Reports to THIS LOGIN on any device it signs into, regardless of that device's own role in Settings → POS Terminal Access. Not a tab — a login-level override, for promoting a specific person without having to find and relabel their physical terminal." },
  ],
  // Matches MARKETING_TAB_IDS in Marketing.jsx exactly. "settings" is never
  // gated there, same convention as Inventory/Cashier's always-on settings.
  "Marketing": [
    { id: "campaigns", label: "Campaigns", desc: "Create and manage offers/campaigns." },
    { id: "imc", label: "IMC Planner", desc: "Integrated campaign plan across channels." },
    { id: "calendar", label: "Offer calendar", desc: "See upcoming campaign launches." },
    { id: "roi", label: "ROI tracker", desc: "Log sales impact and redemptions." },
  ],
  // Matches HR_TAB_IDS in hr.jsx exactly (MENU.map(m => m.id)). "settings" is
  // never gated there, same convention as every other department above.
  "HR": [
    { id: "dashboard", label: "Overview", desc: "HR dashboard summary." },
    { id: "employees", label: "People", desc: "View and manage employee records." },
    { id: "floor-staff", label: "Floor Staff", desc: "Manage store floor staff records." },
    { id: "tasks", label: "Tasks", desc: "Assign and track internal tasks." },
    { id: "attendance", label: "Attendance", desc: "View and mark attendance." },
    { id: "leaves", label: "Leave Centre", desc: "Approve/reject leave requests." },
    { id: "salary", label: "Payroll", desc: "View/manage payroll records." },
    { id: "holidays", label: "Holiday Calendar", desc: "Manage the holiday calendar (HQ only regardless of this tick)." },
  ],
  // Matches PRODUCTION_TAB_IDS in ProductionJobWork.jsx exactly
  // (WORKFLOW_STEPS.map(s => s.key)). "settings" is never gated there.
  "Production & Job Work": [
    { id: "overview", label: "Overview", desc: "Production dashboard summary." },
    { id: "techpack", label: "1 · Tech Pack", desc: "View released design instructions." },
    { id: "bom", label: "2 · Style BOM & Fabric Plan", desc: "Calculate fabric/material requirements." },
    { id: "fabric", label: "3 · Fabric Buying", desc: "Raise fabric purchase orders." },
    { id: "hybrid", label: "4 · Hybrid Production", desc: "Run in-house production batches." },
    { id: "workstation", label: "5 · Workstation Display", desc: "Floor display for active batches." },
    { id: "orders", label: "6 · Standalone Job Work", desc: "Send material to an external job worker." },
    { id: "vendors", label: "7 · Vendors", desc: "Manage fabric/job-work vendors." },
    { id: "po-list", label: "8 · Purchase Orders", desc: "View tenant purchase orders." },
    { id: "design-collab", label: "Design Queries", desc: "Raise/answer queries with Design & Pattern." },
  ],
  // Matches DESIGN_TAB_IDS in dnp.jsx exactly (TABS.map(([id]) => id)).
  // "settings" is never gated there.
  "Design & Pattern": [
    { id: "dashboard", label: "Dashboard", desc: "Design readiness summary." },
    { id: "research", label: "Research & Mood Boards", desc: "Season, market and trend references." },
    { id: "themes", label: "Collections & Themes", desc: "Season/collection creative direction." },
    { id: "projects", label: "Design Projects", desc: "One record per style, idea to release." },
    { id: "patterns", label: "Patterns", desc: "Controlled pattern, grading and consumption." },
    { id: "artwork", label: "Print & Artwork", desc: "Versioned print/embroidery references." },
    { id: "samples", label: "Samples & Approval", desc: "Sample rounds and approval decisions." },
    { id: "techpacks", label: "Tech Packs", desc: "Tech pack library shared with Production." },
    { id: "handoff", label: "Production Handoff", desc: "Release approved designs to Production." },
    { id: "floorops", label: "Daily Floor Log", desc: "Floor worker production entries and KPIs." },
    { id: "fabric", label: "Fabric & Production", desc: "Fabric lot receive/issue/consume tracking." },
    { id: "queries", label: "Queries", desc: "Technical clarifications with Production." },
    { id: "changes", label: "Change Control", desc: "Post-release specification changes." },
    { id: "reports", label: "Reports", desc: "Design & Pattern reporting." },
  ],
  // Matches FINANCE_TAB_IDS in FinanceWorkspace.jsx exactly (navItems.map(i
  // => i.id)) -- NOT FinanceSidebar.jsx, which is dead/unused code with a
  // different, stale id set. "settings" is never gated here.
  "Finance": [
    { id: "dashboard", label: "Finance dashboard", desc: "Finance KPIs and recent vouchers." },
    { id: "payables", label: "Accounts payable", desc: "Approved purchase-invoice balances; record vendor payments." },
    { id: "receivables", label: "Accounts receivable", desc: "Credit/Udhar/Invoice POS bills and receipts." },
    { id: "vendorMaster", label: "Vendor master", desc: "Manage finance vendor records." },
    { id: "accountMaster", label: "Cash & bank accounts", desc: "Manage cash/bank account records." },
    { id: "balancedVouchers", label: "Journal & contra", desc: "Balanced journal/contra vouchers." },
    { id: "invoiceVendorLinks", label: "Link payable vendors", desc: "Link purchase invoices to finance vendors; pay." },
    { id: "cashBankOpening", label: "Cash & bank openings", desc: "Opening balances for cash/bank accounts." },
    { id: "vendorOpening", label: "Vendor opening balances", desc: "Opening balances for vendors." },
    { id: "creditorAccounts", label: "Vendor creditor accounts", desc: "Vendor creditor account records." },
    { id: "paymentReconciliation", label: "Payment reconciliation", desc: "Reconcile recorded payments." },
    { id: "vendorLedger", label: "Vendor ledger", desc: "Per-vendor ledger history." },
    { id: "vouchers", label: "Vouchers & notes", desc: "Post cash/bank/journal/expense vouchers and notes." },
    { id: "aging", label: "Outstanding aging", desc: "Accounts payable aging buckets." },
    { id: "reports", label: "GST & reports", desc: "GST summary and voucher reports." },
  ],
  // Matches FORECAST_TAB_IDS in ForecastAnalytics.jsx exactly -- includes
  // ids gated behind feature flags (Data Hub / product enrichment /
  // Citimart) so a tick still works whether or not that flag is on for
  // this tenant. "settings" is never gated here.
  "Forecast & Analytics": [
    { id: "dashboard", label: "Overview", desc: "Forecast & analytics dashboard." },
    { id: "demand", label: "Demand Forecast", desc: "Demand forecasting by SKU." },
    { id: "vendors", label: "Vendor Ranking", desc: "Vendor performance ranking." },
    { id: "purchase", label: "Purchase Plan", desc: "Suggested purchase planning." },
    { id: "alerts", label: "Low Stock Alerts", desc: "Low-stock alert feed." },
    { id: "stockgap", label: "Stock Gap Report", desc: "Stock gap analysis report." },
    { id: "stockgap-upload", label: "Stock Gap Data Upload", desc: "Upload stock gap source data." },
    { id: "vendor-sales", label: "Vendor Sales Ranking", desc: "Vendor sales performance ranking (Data Hub tenants)." },
    { id: "design-performance", label: "Design Performance", desc: "Design-level sales performance (Data Hub tenants)." },
    { id: "design-themes", label: "Theme Planning", desc: "Season/theme planning (Data Hub tenants)." },
    { id: "store-value", label: "Store Stock Value", desc: "Per-store stock value (Data Hub tenants)." },
    { id: "import", label: "Data Import", desc: "Bulk data import (Data Hub tenants)." },
    { id: "citimart-data-hub", label: "Citimart Data Hub", desc: "Citimart-specific data hub." },
    { id: "citimart-inventory", label: "Store-wise Inventory", desc: "Citimart store-wise inventory." },
  ],
};

// Only ever at most one secondary department per login (see "Secondary
// department" picker below), so this prefix never needs to encode WHICH
// department it is -- it just marks "this tab id belongs to the secondary
// department, not the primary one". Keeps a primary department's tab ids
// exactly as they've always been stored (no migration for existing staff
// logins) while still letting the SAME flat `permissions` array hold a
// second department's tabs without id collisions (e.g. "dashboard" is used
// by HR, Finance, Design & Pattern AND Forecast & Analytics). Must match
// src/utils/staffTabAccess.js's SECONDARY_PREFIX and the backend's own
// "sec::" convention (deps.py's require_staff_tab, customer_crm_routes.py's
// admin_crm_tabs) exactly.
const SECONDARY_PREFIX = "sec::";

// Flat checklist, deliberately simpler than PermissionPicker's grouped/toned
// layout above -- these are sub-tabs of one already-chosen department, not a
// department picker, so they don't need the same visual weight. `secondary`
// renders the SAME picker for a login's secondary department -- ticks/reads
// "sec::"-prefixed ids instead of bare ones so they can't collide with the
// primary department's own tab ids in the shared `permissions` array.
function DepartmentTabPicker({ department, permissions, onToggle, secondary = false }) {
  const tabs = DEPARTMENT_TAB_PERMISSIONS[department];
  if (!tabs) return null;
  const prefix = secondary ? SECONDARY_PREFIX : "";
  return (
    <div className="mt-1.5">
      <div className="grid grid-cols-2 gap-2">
        {tabs.map((t) => {
          const key = prefix + t.id;
          const active = permissions.includes(key);
          return (
            <button
              key={key}
              type="button"
              onClick={() => onToggle(key)}
              title={t.desc}
              className={`relative flex items-center gap-2 text-left px-3 py-2.5 rounded-xl text-xs font-semibold border transition ${
                active
                  ? "bg-teal-600 text-white border-transparent shadow-sm"
                  : "bg-white text-teal-700 border-teal-200 hover:bg-teal-50"
              }`}
            >
              <span className="truncate">{t.label}</span>
              {active && <Check className="w-3.5 h-3.5 ml-auto shrink-0" />}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">💡 Hover any tab for what it unlocks. Ticking a tab limits access to the selected tabs. {department === "Inventory" ? "Discount Manager and Promotions grants also limit access to those tools and any tabs selected here. With none of these selected, every Inventory tab is allowed." : `Leave all unticked to allow every ${department} tab for this store.`}</p>
    </div>
  );
}

const TONE = {
  emerald: { ring: "ring-emerald-500", bg: "bg-emerald-600", text: "text-emerald-700", soft: "bg-emerald-50", border: "border-emerald-200" },
  indigo: { ring: "ring-indigo-500", bg: "bg-indigo-600", text: "text-indigo-700", soft: "bg-indigo-50", border: "border-indigo-200" },
  amber: { ring: "ring-amber-500", bg: "bg-amber-600", text: "text-amber-700", soft: "bg-amber-50", border: "border-amber-200" },
  violet: { ring: "ring-violet-500", bg: "bg-violet-600", text: "text-violet-700", soft: "bg-violet-50", border: "border-violet-200" },
};

const AVATAR_COLORS = ["bg-emerald-500", "bg-indigo-500", "bg-amber-500", "bg-rose-500", "bg-sky-500", "bg-violet-500"];
const avatarColor = (seed) => AVATAR_COLORS[Math.abs([...seed].reduce((a, c) => a + c.charCodeAt(0), 0)) % AVATAR_COLORS.length];
const initials = (name) => (name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

const INP = "w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-emerald-400/40 focus:border-emerald-400 transition bg-white";
const LBL = "block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5";

const EMPTY_FORM = { name: "", username: "", password: "", store_id: "", department: "", secondary_department: "", permissions: [] };

// Shared by AddStaffModal (new login) and EditAccessModal (changing an
// existing one) -- same grouped, iconed tab picker either way.
function PermissionPicker({ permissions, onToggle, allowedPermissions }) {
  const visibleGroups = useMemo(() => {
    if (!allowedPermissions) return PERMISSION_GROUPS;
    return PERMISSION_GROUPS
      .map((g) => ({ ...g, items: g.items.filter((p) => allowedPermissions.includes(p.id)) }))
      .filter((g) => g.items.length);
  }, [allowedPermissions]);

  return (
    <div className="space-y-3 mt-1.5">
      {visibleGroups.map((g) => {
        const t = TONE[g.tone];
        return (
          <div key={g.label}>
            <p className={`text-[10px] font-bold uppercase tracking-wider ${t.text} mb-1.5`}>{g.label}</p>
            <div className="grid grid-cols-2 gap-2">
              {g.items.map((p) => {
                const Icon = p.icon;
                const active = permissions.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onToggle(p.id)}
                    className={`relative flex items-center gap-2 text-left px-3 py-2.5 rounded-xl text-xs font-semibold border transition ${
                      active
                        ? `${t.bg} text-white border-transparent shadow-sm`
                        : `bg-white ${t.text} ${t.border} hover:${t.soft}`
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-white" : ""}`} />
                    <span className="truncate">{p.label}</span>
                    {active && <Check className="w-3.5 h-3.5 ml-auto shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      {visibleGroups.length === 0 && (
        <p className="text-xs text-slate-400 italic">You don't hold any grantable permissions yourself yet — ask HQ to assign some to your account first.</p>
      )}
    </div>
  );
}

function EditAccessModal({ staff, allowedPermissions, onClose, onSaved }) {
  const [permissions, setPermissions] = useState(staff.permissions || []);
  const [secondaryDept, setSecondaryDept] = useState(staff.secondary_department || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [username, setUsername] = useState(staff.username || "");
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [usernameError, setUsernameError] = useState("");

  const togglePerm = (id) => {
    setPermissions((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  };

  const secondaryOptions = STAFF_DEPARTMENTS.filter((d) => d !== staff.department);

  const handleSaveUsername = async () => {
    const next = username.trim().toLowerCase();
    if (!next || /\s/.test(next)) {
      setUsernameError("Username is required and cannot contain spaces.");
      return;
    }
    if (next === staff.username) return;
    setUsernameError("");
    setUsernameSaving(true);
    try {
      await api(`/staff-users/${staff.id}/username`, { method: "PATCH", body: JSON.stringify({ username: next }) });
      toast.success(`Username changed to @${next}`);
      staff.username = next;
      await onSaved();
    } catch (e) {
      setUsernameError(e.message || "Could not update username");
    } finally {
      setUsernameSaving(false);
    }
  };

  const handleSave = async () => {
    setError("");
    setSaving(true);
    try {
      await api(`/staff-users/${staff.id}/permissions`, {
        method: "PATCH",
        body: JSON.stringify({ permissions, secondary_department: secondaryDept }),
      });
      toast.success(`Access updated for @${staff.username}`);
      // Wait for the staff list to actually refetch before closing --
      // otherwise reopening "Edit Access" right away can still show the
      // pre-save permissions because the parent's `staff` state hasn't
      // been replaced yet (GET /staff-users is still in flight).
      await onSaved();
      onClose();
    } catch (e) {
      setError(e.message || "Could not update access");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[210] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="relative px-6 py-5 border-b border-slate-100 bg-gradient-to-br from-emerald-600 via-teal-600 to-emerald-700 rounded-t-3xl overflow-hidden">
          <div className="relative flex items-center justify-between">
            <div>
              <h2 className="text-lg font-black text-white tracking-tight">Edit Access</h2>
              <p className="text-[11px] text-emerald-100/90">{staff.store_name || staff.store_id}</p>
            </div>
            <button onClick={onClose} className="text-emerald-100 hover:text-white hover:bg-white/10 rounded-full p-1.5 transition">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-3">
          <label className={LBL}>Username</label>
          <div className="flex items-center gap-2">
            <span className="text-slate-400 text-sm font-bold">@</span>
            <input
              className={INP}
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              onKeyDown={(e) => e.key === "Enter" && handleSaveUsername()}
            />
            <button
              onClick={handleSaveUsername}
              disabled={usernameSaving || username.trim().toLowerCase() === staff.username}
              className="shrink-0 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition disabled:opacity-50"
            >
              {usernameSaving ? "Saving…" : "Save"}
            </button>
          </div>
          {usernameError && <p className="text-[11px] font-semibold text-rose-600">{usernameError}</p>}

          <label className={`${LBL} mt-4`}>Tabs this login can use</label>
          <PermissionPicker permissions={permissions} onToggle={togglePerm} allowedPermissions={allowedPermissions} />
          {(permissions.includes("discount_manager") || permissions.includes("promotions_manager")) && (
            <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              ⚠️ {permissions.includes("discount_manager") && permissions.includes("promotions_manager")
                ? "Discount Manager and Promotions are"
                : permissions.includes("discount_manager") ? "Discount Manager is" : "Promotions is"} tenant-wide — anything this login sets goes live at every store in the tenant, not just its own.
            </p>
          )}
          {DEPARTMENT_TAB_PERMISSIONS[staff.department] && (
            <>
              <label className={`${LBL} mt-4`}>{staff.department} tabs (optional — narrows which {staff.department} pages this login sees)</label>
              <DepartmentTabPicker department={staff.department} permissions={permissions} onToggle={togglePerm} />
            </>
          )}

          <label className={`${LBL} mt-4`}>Secondary department (optional)</label>
          <select className={INP} value={secondaryDept} onChange={(e) => setSecondaryDept(e.target.value)}>
            <option value="">None — only {staff.department}</option>
            {secondaryOptions.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-slate-400">Lets this login ALSO sign into a second department's dashboard, picked from the department switcher after login, on top of {staff.department}.</p>
          {secondaryDept && DEPARTMENT_TAB_PERMISSIONS[secondaryDept] && (
            <>
              <label className={`${LBL} mt-3`}>{secondaryDept} tabs (optional — narrows which {secondaryDept} pages this login sees)</label>
              <DepartmentTabPicker department={secondaryDept} permissions={permissions} onToggle={togglePerm} secondary />
            </>
          )}

          {error && <p className="text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 p-5 border-t border-slate-100 bg-slate-50/60 rounded-b-3xl">
          <button onClick={onClose} className="px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition">Cancel</button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl text-sm font-bold hover:shadow-lg hover:shadow-emerald-600/20 transition disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save Access"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// `fixedStoreId`/`fixedStoreName` are set when a store/department admin
// (not HQ) is creating one of these for their own store -- the store
// picker is hidden since it's implicit, and the backend independently
// rejects any store_id other than the creator's own regardless.
function AddStaffModal({ stores, fixedStoreId, fixedStoreName, allowedPermissions, onClose, onCreated }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_FORM, store_id: fixedStoreId || "" }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const togglePerm = (id) => {
    setForm((f) => ({
      ...f,
      permissions: f.permissions.includes(id) ? f.permissions.filter((p) => p !== id) : [...f.permissions, id],
    }));
  };

  const handleSave = async () => {
    setError("");
    if (!form.name.trim() || !form.username.trim() || !form.password || !form.store_id || !form.department) {
      setError("Name, username, password, store, and department are all required -- department decides which dashboard this login lands on.");
      return;
    }
    if (form.permissions.length === 0) {
      setError("Tick at least one tab -- a login with no tabs can sign in but won't be able to do anything.");
      return;
    }
    if (form.secondary_department && form.secondary_department === form.department) {
      setError("Secondary department must be different from the primary department.");
      return;
    }
    setSaving(true);
    try {
      const payload = { ...form, store_id: form.store_id === "__HQ__" ? "" : form.store_id };
      await api("/staff-users", { method: "POST", body: JSON.stringify(payload) });
      toast.success(`Staff login "${form.username}" created`);
      onCreated();
      onClose();
    } catch (e) {
      setError(e.message || "Could not create staff login");
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[200] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto animate-[fadeInUp_.18s_ease-out]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative px-6 py-5 border-b border-slate-100 bg-gradient-to-br from-emerald-600 via-teal-600 to-emerald-700 rounded-t-3xl overflow-hidden">
          <div className="absolute -top-8 -right-8 w-32 h-32 rounded-full bg-white/10" />
          <div className="absolute -bottom-10 -left-6 w-28 h-28 rounded-full bg-white/10" />
          <div className="relative flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center">
                <UserPlus className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-black text-white tracking-tight">New Staff Login</h2>
                <p className="text-[11px] text-emerald-100/90">Username + password — no email required</p>
              </div>
            </div>
            <button onClick={onClose} className="text-emerald-100 hover:text-white hover:bg-white/10 rounded-full p-1.5 transition">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <label className={LBL}>Name</label>
            <input className={INP} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Priya (Counter 2)" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LBL}>Username</label>
              <input className={INP} value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value.toLowerCase().replace(/\s/g, "") }))} placeholder="priya.store2" />
            </div>
            <div>
              <label className={LBL}>Password</label>
              <input className={INP} type="text" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} placeholder="Set a password" />
            </div>
          </div>

          {fixedStoreId ? (
            <div>
              <label className={LBL}>Store</label>
              <div className={`${INP} flex items-center gap-2 bg-slate-50 text-slate-600 font-semibold`}>
                <StoreIcon className="w-4 h-4 text-slate-400" /> {fixedStoreName || fixedStoreId}
              </div>
            </div>
          ) : (
            <div>
              <label className={LBL}>Store</label>
              <select className={INP} value={form.store_id} onChange={(e) => setForm((f) => ({ ...f, store_id: e.target.value }))}>
                <option value="">Select a store…</option>
                <option value="__HQ__">HQ-wide (no single store — full central reach)</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}{s.code ? ` (${s.code})` : ""}</option>
                ))}
              </select>
              {form.store_id === "__HQ__" && (
                <p className="mt-1.5 text-[11px] text-indigo-700 font-medium">
                  This login won't be tied to one store — it can reach HQ-level Inventory tabs (Central Stock List, Stock Allocation, GRC/GRN/Supplier Return, Sales Report), narrowed to whichever tabs are ticked below.
                </p>
              )}
              {stores.length === 0 && form.store_id !== "__HQ__" && (
                <p className="mt-1.5 text-[11px] text-amber-600 font-medium">No stores found for this tenant yet — create a store first under Stores & Admins.</p>
              )}
            </div>
          )}

          <div>
            <label className={LBL}>Department (decides which dashboard this login lands on)</label>
            <select
              className={INP}
              value={form.department}
              onChange={(e) => setForm((f) => ({
                ...f,
                department: e.target.value,
                secondary_department: f.secondary_department === e.target.value ? "" : f.secondary_department,
              }))}
            >
              <option value="">Select a department…</option>
              {STAFF_DEPARTMENTS.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div>
            <label className={LBL}>Secondary department (optional)</label>
            <select
              className={INP}
              value={form.secondary_department}
              onChange={(e) => setForm((f) => ({ ...f, secondary_department: e.target.value }))}
            >
              <option value="">None</option>
              {STAFF_DEPARTMENTS.filter((d) => d !== form.department).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] text-slate-400">Lets this login ALSO sign into a second department's dashboard, picked from the department switcher after login, on top of the primary one above.</p>
          </div>

          <div>
            <label className={LBL}>Tabs this login can use</label>
            <PermissionPicker permissions={form.permissions} onToggle={togglePerm} allowedPermissions={allowedPermissions} />
            {(form.permissions.includes("discount_manager") || form.permissions.includes("promotions_manager")) && (
              <p className="mt-2 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                ⚠️ {form.permissions.includes("discount_manager") && form.permissions.includes("promotions_manager")
                  ? "Discount Manager and Promotions are"
                  : form.permissions.includes("discount_manager") ? "Discount Manager is" : "Promotions is"} tenant-wide — anything this login sets goes live at every store in the tenant, not just its own.
              </p>
            )}
          </div>

          {DEPARTMENT_TAB_PERMISSIONS[form.department] && (
            <div>
              <label className={LBL}>{form.department} tabs (optional — narrows which {form.department} pages this login sees)</label>
              <DepartmentTabPicker department={form.department} permissions={form.permissions} onToggle={togglePerm} />
            </div>
          )}

          {form.secondary_department && DEPARTMENT_TAB_PERMISSIONS[form.secondary_department] && (
            <div>
              <label className={LBL}>{form.secondary_department} tabs (optional — narrows which {form.secondary_department} pages this login sees)</label>
              <DepartmentTabPicker department={form.secondary_department} permissions={form.permissions} onToggle={togglePerm} secondary />
            </div>
          )}

          {error && (
            <p className="text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{error}</p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 p-5 border-t border-slate-100 bg-slate-50/60 rounded-b-3xl">
          <button onClick={onClose} className="px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition">Cancel</button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl text-sm font-bold hover:shadow-lg hover:shadow-emerald-600/20 transition disabled:opacity-60"
          >
            {saving ? "Creating…" : (<><Sparkles className="w-4 h-4" /> Create Login</>)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function StaffLoginsPanel({ stores = [], fixedStoreId, fixedStoreName, allowedPermissions, onClose }) {
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState("");

  const fetchStaff = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api("/staff-users");
      setStaff(Array.isArray(data) ? data : []);
    } catch (e) {
      toast.error(e.message || "Failed to load staff logins");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchStaff(); }, [fetchStaff]);

  const handleToggleStatus = async (s) => {
    const next = s.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    try {
      await api(`/staff-users/${s.id}/status`, { method: "PATCH", body: JSON.stringify({ status: next }) });
      toast.success(`${s.username} ${next === "ACTIVE" ? "reactivated" : "suspended"}`);
      fetchStaff();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const handleDelete = async (s) => {
    if (!window.confirm(`Delete the staff login "${s.username}"? This cannot be undone.`)) return;
    try {
      await api(`/staff-users/${s.id}`, { method: "DELETE" });
      toast.success("Staff login deleted");
      fetchStaff();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const handleResetPassword = async () => {
    if (!newPassword || newPassword.length < 4) {
      toast.error("Password must be at least 4 characters.");
      return;
    }
    try {
      await api(`/staff-users/${resetTarget.id}/reset-password`, { method: "POST", body: JSON.stringify({ password: newPassword }) });
      toast.success(`Password reset for ${resetTarget.username}`);
      setResetTarget(null);
      setNewPassword("");
    } catch (e) {
      toast.error(e.message);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[180] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <style>{`@keyframes fadeInUp { from { opacity:0; transform:translateY(10px);} to {opacity:1; transform:none;} }`}</style>
      <div
        className="bg-white rounded-3xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto animate-[fadeInUp_.18s_ease-out]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative px-6 py-5 border-b border-slate-100 bg-gradient-to-br from-emerald-600 via-teal-600 to-emerald-700 rounded-t-3xl overflow-hidden">
          <div className="absolute -top-10 -right-10 w-36 h-36 rounded-full bg-white/10" />
          <div className="absolute -bottom-12 -left-8 w-32 h-32 rounded-full bg-white/10" />
          <div className="relative flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center">
                <Users2 className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-black text-white tracking-tight">Staff Logins</h2>
                <p className="text-[11px] text-emerald-100/90">{staff.length} login{staff.length !== 1 ? "s" : ""} across your stores</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowAdd(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-white text-emerald-700 rounded-xl text-sm font-bold hover:bg-emerald-50 transition shadow-sm"
              >
                <UserPlus className="w-4 h-4" /> New Staff Login
              </button>
              <button onClick={onClose} className="text-emerald-100 hover:text-white hover:bg-white/10 rounded-full p-1.5 transition">
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        <div className="p-6">
          <p className="text-xs text-slate-500 mb-4">
            Username + password logins scoped to one store and a chosen set of tabs — for cashiers and other
            staff who don't need a full admin account or their own email.
          </p>

          {loading ? (
            <p className="text-sm text-slate-400 py-10 text-center">Loading…</p>
          ) : staff.length === 0 ? (
            <div className="py-12 text-center">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 flex items-center justify-center mb-3">
                <Users2 className="w-6 h-6 text-emerald-500" />
              </div>
              <p className="text-sm font-semibold text-slate-600">No staff logins yet</p>
              <p className="text-xs text-slate-400 mt-1">Click "New Staff Login" to create the first one.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {staff.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-3 p-3.5 border border-slate-100 rounded-2xl hover:border-slate-200 hover:shadow-sm transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-10 h-10 rounded-xl ${avatarColor(s.username || s.name || "?")} text-white flex items-center justify-center text-sm font-black shrink-0`}>
                      {initials(s.name || s.username)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-800 truncate">
                        {s.name} <span className="text-slate-400 font-normal">@{s.username}</span>
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1 flex-wrap">
                        <StoreIcon className="w-3 h-3" /> {s.store_name || s.store_id}
                        <span className="text-slate-300">·</span>
                        {s.department || "—"}{s.secondary_department ? ` + ${s.secondary_department}` : ""}
                        <span className="text-slate-300">·</span>
                        {(s.permissions || []).length} tab{(s.permissions || []).length !== 1 ? "s" : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${s.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                      {s.status === "ACTIVE" ? "Active" : "Suspended"}
                    </span>
                    <button title="Edit access" onClick={() => setEditTarget(s)} className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button title="Reset password" onClick={() => setResetTarget(s)} className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition">
                      <KeyRound className="w-4 h-4" />
                    </button>
                    <button title={s.status === "ACTIVE" ? "Suspend" : "Reactivate"} onClick={() => handleToggleStatus(s)} className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition">
                      {s.status === "ACTIVE" ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                    </button>
                    <button title="Delete" onClick={() => handleDelete(s)} className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showAdd && (
        <AddStaffModal
          stores={stores}
          fixedStoreId={fixedStoreId}
          fixedStoreName={fixedStoreName}
          allowedPermissions={allowedPermissions}
          onClose={() => setShowAdd(false)}
          onCreated={fetchStaff}
        />
      )}

      {editTarget && (
        <EditAccessModal
          staff={editTarget}
          allowedPermissions={allowedPermissions}
          onClose={() => setEditTarget(null)}
          onSaved={fetchStaff}
        />
      )}

      {resetTarget && (
        <div className="fixed inset-0 z-[220] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={() => setResetTarget(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-1">
              <KeyRound className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-800">Reset password</h3>
            </div>
            <p className="text-xs text-slate-500 mb-4">for @{resetTarget.username}</p>
            <input className={INP} type="text" placeholder="New password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            <div className="flex items-center justify-end gap-2 mt-4">
              <button onClick={() => setResetTarget(null)} className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition">Cancel</button>
              <button onClick={handleResetPassword} className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl text-sm font-bold hover:shadow-lg hover:shadow-emerald-600/20 transition">Reset</button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}
