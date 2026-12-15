

import React, { Suspense, useMemo, useState, useEffect, useRef } from "react";
import { logoutOrReturnToDepartmentSelector } from "../../utils/authRedirect";
import { getStaffTabsFor } from "../../utils/staffTabAccess";
import { FaBars, FaCog, FaQuestionCircle } from "react-icons/fa";
import InternalNotificationBell from "../InternalNotificationBell.jsx";
import InternalChatPanel from "../InternalChatPanel.jsx";
import InventoryManagementSidebar from "./InventoryManagementSidebar";
import InventoryManagementCurrentStockList from "./InventoryManagementCurrentStockList";
import InventoryManagementStockLedgerMovement from "./InventoryManagementStockLedgerMovement";
import InventoryManagementReorderLevelSetup from "./InventoryManagementReorderLevelSetup";
import InventoryManagementStockAdjustment from "./InventoryManagementStockAdjustment";
import InventoryManagementStockTake from "./InventoryManagementStockTake";
import InventoryManagementStockTransfer from "./InventoryManagementStockTransfer";
import InventoryManagementDamageAndReturn from "./InventoryManagementDamageAndReturn";
import InventoryManagementStockSummeryOverview from "./InventoryManagementStockSummaryOverview";
import InventoryManagemntExpiryAgingItems from "./InventoryManagementExpiryAgingItems";
import InventoryManagementStockValuationReport from "./InventoryManagementStockValuationReport";
import InventoryManagementHierarchySalesReport from "./InventoryManagementHierarchySalesReport";
import AdminSalesReport from "../Admin/Salesreport.jsx";
import InventoryManagementItemAgingReport from "./InventoryManagementItemAgingReport";
import InventoryManagementDailyStockMovement from "./InventoryManagementDailyStockMovement";
import InventoryManagementWareHouseWizeStock from "./InventoryManagementWareHouseWizeStock";
import InventoryManagementPoGrnVariance from "./InventoryManagementPoGrnVariance";
import InventoryManagementStockVarianceTrend from "./InventoryManagementStockVarianceTrend";
import InventoryManagementDiscountManager from "./InventoryManagementDiscountManager";
import InventoryManagementPromotions from "./InventoryManagementPromotions";
import InventoryManagementSettings from "./InventoryManagementSettings";
import InventoryManagementStockAllocation from "./InventoryManagementStockAllocation";
import AdminStoreWiseInventory from "../Admin/AdminStoreWiseInventory.jsx";
import InventoryManagementStoreStock from "./Inventorymanagementstorestock.jsx";
import GRRC from "./GRRC";
import GRN from "./GRN";
import SupplierReturnRegister from "./SupplierReturnRegister.jsx";
import RetailerHelpSupport from "../RetailerHelpSupport";

const COMPANY_NAME = "RMS";

// Read fresh on every render — not cached at module level
function getStoreContext() {
  // `admin_*` is written by the current login. Fall back only for a legacy
  // session so a previous retailer's store key can never win.
  const storeId   = localStorage.getItem("admin_store_id") || localStorage.getItem("store_id") || "";
  const storeName = localStorage.getItem("admin_store_name") || localStorage.getItem("store_name") || "";
  return {
    storeId,
    storeName,
    isHQ:    !storeId,
    isStore: !!storeId,
  };
}

// ── Page titles ──────────────────────────────────────────────────────────────
function labelFromKey(key, storeName = "") {
  switch (key) {
    // Dashboard (HQ only)
    case "dashboard.summary":     return "Stock Summary Overview";
    case "dashboard.aging":       return "Expiry & Aging Items";

    // Stock
    case "stock.currentList":     return "Central Stock List";
    case "stock.storeStock":      return `Store Stock — ${storeName || "Store"}`;
    case "stock.ledger":          return "Stock Ledger / Movement";
    case "stock.reorderLevel":    return "Reorder Level Setup";
    case "stock.adjustment":      return "Stock Adjustment";
    case "stock.stockTake":       return "Stock Take";
    case "stock.transfer":        return "Stock Transfer";
    case "stock.allocation":      return "Stock Allocation";
    case "stock.storeOverview":   return "Store Allocation Overview";
    case "stock.damagedReturned": return "Damaged / Returned Stock";

    // GRN (HQ only)
    case "grn.grn":               return "Goods Receipt Note (GRN)";
    case "grn.grc":               return "Goods Return Challan (GRC)";
    case "grn.supplierReturn":    return "Supplier Return Register";

    // Reports
    case "reports.salesReport": return "Sales Report";
    case "reports.hierarchySales": return "Division/Section Sales Report";
    case "reports.valuation":     return "Stock Valuation Report";
    case "reports.itemAging":     return "Item Aging Report";
    case "reports.dailyMovement": return "Daily Stock Movement";
    case "reports.warehouseWise": return "Warehouse Wise Stock";
    case "reports.poGrnVariance": return "PO vs GRN Variance";
    case "reports.stockVarianceTrend": return "Stock Variance Trend";
    case "stock.discounts": return "Discount Manager";
    case "stock.promotions": return "Promotions";

    case "settings":              return "Settings";
    case "support":               return "Help & Support";
    default:                      return "Inventory Dashboard";
  }
}

// ── Loaders ──────────────────────────────────────────────────────────────────
function PageLoader() {
  return (
    <div className="p-6">
      <p className="text-sm font-semibold text-slate-900">Loading…</p>
    </div>
  );
}

function MinimalPlaceholder({ title, subtitle }) {
  return (
    <div className="p-6">
      <h2 className="text-2xl font-bold text-slate-900">{title}</h2>
      <p className="mt-2 text-sm text-slate-700">{subtitle || "Content will go here."}</p>
      <div className="mt-5 rounded-2xl border border-slate-200 bg-white/70 p-4">
        <p className="text-xs font-semibold text-slate-600">
          Active: <span className="text-slate-900">{String(title)}</span>
        </p>
      </div>
    </div>
  );
}

// ── Access denied page (shown when store admin tries HQ-only page) ────────────
function HQOnly() {
  return (
    <div className="p-8 flex flex-col items-center justify-center gap-4 text-center min-h-[40vh]">
      <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center text-3xl">
        🏢
      </div>
      <h2 className="text-lg font-bold text-slate-800">HQ Access Only</h2>
      <p className="text-sm text-slate-500 max-w-xs">
        This page is managed at Head Office level. Contact your HQ Inventory admin.
      </p>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function InventoryManagement() {

  const { storeId, storeName, isHQ, isStore } = getStoreContext();
  // A single-store business receives goods directly into its primary store.
  // Branches of a multi-store retailer continue to receive through HQ.
  const isSingleStore = localStorage.getItem("admin_account_type") === "single_store";
  const canReceiveAtStore = isHQ || (isStore && isSingleStore);
  const cachedPermissions = (() => {
    try {
      const cached = JSON.parse(localStorage.getItem("admin_login_data") || "{}");
      return Array.isArray(cached.permissions) ? cached.permissions : [];
    } catch {
      return [];
    }
  })();
  // Discount Manager and Promotions are tenant-wide tools (a change here
  // applies at every store, not just this one) — a true HQ ADMIN account
  // always has access to both; a store admin, or an HQ-SCOPED STAFF login,
  // only gets whichever HQ has explicitly granted (StaffLoginsPanel.jsx's
  // top-level permission picker, separate from the department-tab picker).
  // These are two SEPARATE permissions ("discount_manager",
  // "promotions_manager" — see Hqadminmanagement.jsx's PERMISSIONS list and
  // deps.get_hq_or_discount_manager_tenant / get_hq_or_promotions_manager_tenant
  // on the backend) — HQ can grant one, both, or neither. Cached in
  // admin_login_data by DepartmentRouteGuard on every route verify, so this
  // reads instantly with no extra network call.
  //
  // isStaff is read here (not just below) because an HQ-scoped staff login
  // also satisfies isHQ (store_id: null) -- without excluding it, isHQ alone
  // would silently hand every HQ-scoped staff login BOTH tenant-wide tools
  // regardless of what was actually ticked for them.
  const isStaff = localStorage.getItem("auth_kind") === "staff";
  const canManageDiscounts = (isHQ && !isStaff) || cachedPermissions.includes("discount_manager");
  const canManagePromotions = (isHQ && !isStaff) || cachedPermissions.includes("promotions_manager");
  // A staff login (username+password, no email — StaffLoginsPanel.jsx) can
  // optionally be narrowed to specific Inventory tabs by whoever created it
  // (the ids match the sidebar's own keys, e.g. "stock.storeStock"). An
  // admin account (HQ or store) is never narrowed this way — only a STAFF
  // JWT role gets this treatment, and only when they actually ticked
  // specific tabs; leaving all unticked means "every tab," same as today.
  const inventoryTabIds = [
    "stock.storeStock", "stock.ledger", "stock.adjustment", "stock.stockTake", "stock.transfer",
    "grn.grc", "grn.grn", "grn.supplierReturn", "reports.hierarchySales", "reports.salesReport",
    "stock.currentList", "stock.allocation",
    "dashboard.summary", "dashboard.aging",
    "stock.reorderLevel", "stock.damagedReturned",
    "reports.valuation", "reports.itemAging", "reports.dailyMovement",
    "reports.warehouseWise", "reports.poGrnVariance", "reports.stockVarianceTrend",
  ];
  const selectedInventoryTabs = getStaffTabsFor("Inventory", inventoryTabIds);
  const hasSpecialInventoryGrant = cachedPermissions.includes("discount_manager") || cachedPermissions.includes("promotions_manager");
  const hasInventoryTab = (tab) => !isStaff ||
    (selectedInventoryTabs.length === 0 && !hasSpecialInventoryGrant) || selectedInventoryTabs.includes(tab);
  const defaultTab = isStore
    ? (hasInventoryTab("stock.storeStock") ? "stock.storeStock"
      : selectedInventoryTabs.find((tab) => !tab.startsWith("grn.") || canReceiveAtStore)
        || (canManageDiscounts ? "stock.discounts" : canManagePromotions ? "stock.promotions" : "settings"))
    : "dashboard.summary";
  // Store admin lands on Store Stock. HQ admin lands on Dashboard Summary —
  // unless sessionStorage has a tab saved for THIS identity (same store/HQ
  // login), in which case a refresh stays on that tab instead of bouncing
  // back to the default. sessionStorage (not localStorage) so a closed tab
  // doesn't leak a stale page into a future, possibly different, login.
  const ACTIVE_TAB_KEY = "inv_active_tab";
  const [active, setActive] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(ACTIVE_TAB_KEY) || "null");
      const key = `${storeId || ""}|${isHQ ? "hq" : "store"}`;
      if (saved && saved.identityKey === key && saved.tab &&
          (!inventoryTabIds.includes(saved.tab) || hasInventoryTab(saved.tab)) &&
          (saved.tab !== "stock.discounts" || canManageDiscounts) &&
          (saved.tab !== "stock.promotions" || canManagePromotions)) return saved.tab;
    } catch {
      // ignore malformed/unavailable sessionStorage
    }
    return defaultTab;
  });
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [drawerOpen, setDrawerOpen]                 = useState(false);

  // `active` is only ever seeded from isStore/storeId at the moment this
  // component first mounts -- it has no way to notice a DIFFERENT login
  // (different scope, different store) taking over in the SAME mounted
  // instance (e.g. logging out and back in without a full page reload, or
  // this instance surviving across dev-server hot-reloads). Left alone,
  // whatever page was selected under the OLD login keeps showing under
  // the new one, even though the new login's own HQ/Store chrome (badge,
  // welcome banner, sidebar sections) correctly updates around it -- the
  // exact "Central Stock List under a Store login" mismatch this is
  // guarding against. Re-seeding `active` whenever the actual identity
  // (not just isStore/isHQ, which can coincidentally stay the same
  // across two different store logins) changes closes that gap.
  const identityKey = `${storeId || ""}|${isHQ ? "hq" : "store"}`;
  const prevIdentityKey = useRef(identityKey);
  useEffect(() => {
    if (prevIdentityKey.current !== identityKey) {
      prevIdentityKey.current = identityKey;
      setActive(isStore ? "stock.storeStock" : "dashboard.summary");
    }
  }, [identityKey, isStore]);

  // Persist the current tab per-identity so a page refresh (or hot-reload)
  // reopens the same tab instead of falling back to the dashboard.
  useEffect(() => {
    try {
      sessionStorage.setItem(ACTIVE_TAB_KEY, JSON.stringify({ identityKey, tab: active }));
    } catch {
      // ignore unavailable sessionStorage (e.g. private browsing limits)
    }
  }, [active, identityKey]);

  const pageTitle = useMemo(() => labelFromKey(active, storeName), [active, storeName]);
  const handleLogout = () => logoutOrReturnToDepartmentSelector();

  // Drill-down context carried alongside `active` — e.g. clicking a store
  // card or a "Low Stock" row on the dashboard jumps to a report tab
  // *pre-filtered* to that store/status instead of landing on it blank.
  // Cleared automatically whenever the user picks a DIFFERENT tab from the
  // sidebar so a stale filter never lingers on an unrelated visit.
  const [navContext, setNavContext] = useState(null);
  const navigateTo = (tab, context = null) => {
    setNavContext(context);
    setActive(tab);
  };
  // Sidebar picks always clear any drill-down context from a dashboard click —
  // otherwise a filter from an earlier drill-down could silently leak into an
  // unrelated tab the user opens next.
  const setActiveFromSidebar = (tab) => {
    setNavContext(null);
    setActive(tab);
  };

  // ── Page renderer ──────────────────────────────────────────────────────────
  const renderPage = () => {
    switch (active) {

      // ── DASHBOARD (HQ only) ───────────────────────────────────────────────
      case "dashboard.summary":
        return isHQ && hasInventoryTab("dashboard.summary") ? <InventoryManagementStockSummeryOverview onNavigate={navigateTo} /> : <HQOnly />;
      case "dashboard.aging":
        return isHQ && hasInventoryTab("dashboard.aging") ? <InventoryManagemntExpiryAgingItems /> : <HQOnly />;

      // ── STOCK MANAGEMENT ─────────────────────────────────────────────────

      // Central stock list — HQ only
      case "stock.currentList":
        return isHQ && hasInventoryTab("stock.currentList") ? <InventoryManagementCurrentStockList /> : <HQOnly />;

      // Store stock — Store/Branch only
      case "stock.storeStock":
        return isStore && hasInventoryTab("stock.storeStock") ? <InventoryManagementStoreStock /> : <HQOnly />;

      // Stock Allocation — HQ only (allocates FROM central TO store)
      case "stock.allocation":
        return isHQ && hasInventoryTab("stock.allocation") ? <InventoryManagementStockAllocation /> : <HQOnly />;

      // Which product went to which store, at a glance — central qty plus
      // a per-store column, searchable by barcode/product/SKU. Reuses the
      // same page already built for the Admin dashboard (same endpoints),
      // just surfaced here too since this is where Inventory HQ users
      // actually work day to day.
      // Reuses stock-allocation's own backend endpoints (store-summary,
      // item-matrix) under the hood, so it shares that tab's permission
      // id rather than a separate unenforceable one.
      case "stock.storeOverview":
        return isHQ && hasInventoryTab("stock.allocation") ? <AdminStoreWiseInventory /> : <HQOnly />;

      // These show for BOTH — API is store-aware via JWT
      case "stock.ledger":
        return hasInventoryTab("stock.ledger") ? <InventoryManagementStockLedgerMovement /> : <HQOnly />;
      case "stock.reorderLevel":
        return hasInventoryTab("stock.reorderLevel") ? <InventoryManagementReorderLevelSetup /> : <HQOnly />;
      case "stock.adjustment":
        return hasInventoryTab("stock.adjustment") ? <InventoryManagementStockAdjustment /> : <HQOnly />;
      case "stock.stockTake":
        return hasInventoryTab("stock.stockTake") ? <InventoryManagementStockTake /> : <HQOnly />;
      case "stock.transfer":
        if (!hasInventoryTab("stock.transfer")) return <HQOnly />;
        return isSingleStore
          ? <MinimalPlaceholder title="Stock Transfer is not needed" subtitle="This business has one store and no separate central inventory. Use Stock Ledger for receipts, sales and adjustments." />
          : <InventoryManagementStockTransfer />;
      case "stock.damagedReturned":
        return hasInventoryTab("stock.damagedReturned") ? <InventoryManagementDamageAndReturn /> : <HQOnly />;
      case "stock.discounts":
        return canManageDiscounts ? <InventoryManagementDiscountManager /> : <HQOnly />;
      case "stock.promotions":
        return canManagePromotions ? <InventoryManagementPromotions /> : <HQOnly />;

      // ── GRN / GRC ─────────────────────────────────────────────────────────
      // HQ receives centrally; a single-store tenant receives directly to its
      // own store. Other retailer branches remain HQ-managed.
      case "grn.grn":
        return canReceiveAtStore && hasInventoryTab("grn.grn") ? <GRN /> : <HQOnly />;
      case "grn.grc":
        return canReceiveAtStore && hasInventoryTab("grn.grc") ? <GRRC /> : <HQOnly />;
      case "grn.supplierReturn":
        return canReceiveAtStore && hasInventoryTab("grn.supplierReturn") ? <SupplierReturnRegister /> : <HQOnly />;

      // ── REPORTS (both — API scoped by store_id in JWT) ────────────────────
      case "reports.salesReport":
        return hasInventoryTab("reports.salesReport") ? <AdminSalesReport /> : <HQOnly />;
      case "reports.hierarchySales":
        return hasInventoryTab("reports.hierarchySales") ? <InventoryManagementHierarchySalesReport /> : <HQOnly />;
      case "reports.valuation":
        return hasInventoryTab("reports.valuation") ? <InventoryManagementStockValuationReport /> : <HQOnly />;
      case "reports.itemAging":
        return hasInventoryTab("reports.itemAging") ? <InventoryManagementItemAgingReport /> : <HQOnly />;
      case "reports.dailyMovement":
        return hasInventoryTab("reports.dailyMovement") ? <InventoryManagementDailyStockMovement /> : <HQOnly />;
      case "reports.warehouseWise":
        // Keyed on the drill-down context so clicking a DIFFERENT store/status
        // card while already on this tab remounts it with the new filter —
        // initialWarehouse/initialStatus only seed state on first mount.
        return hasInventoryTab("reports.warehouseWise") ? (
          <InventoryManagementWareHouseWizeStock
            key={`${navContext?.warehouse || ""}|${navContext?.status || ""}`}
            initialWarehouse={navContext?.warehouse || ""}
            initialStatus={navContext?.status || ""}
          />
        ) : <HQOnly />;
      case "reports.poGrnVariance":
        return hasInventoryTab("reports.poGrnVariance") ? <InventoryManagementPoGrnVariance /> : <HQOnly />;
      case "reports.stockVarianceTrend":
        return hasInventoryTab("reports.stockVarianceTrend") ? <InventoryManagementStockVarianceTrend /> : <HQOnly />;

      // ── SETTINGS (both) ───────────────────────────────────────────────────
      case "support":
        return <RetailerHelpSupport />;
      case "settings":
        return <InventoryManagementSettings />;

      default:
        return <MinimalPlaceholder title={pageTitle} />;
    }
  };

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#f5faf9] text-slate-900">

      <div className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(circle_at_top_right,rgba(45,212,191,0.18),transparent_36%),radial-gradient(circle_at_bottom_left,rgba(56,189,248,0.13),transparent_34%)]" />

      {/* Mobile top bar */}
      <div className="lg:hidden sticky top-0 z-50 border-b border-emerald-100 bg-white/95 shadow-sm backdrop-blur-xl pt-[env(safe-area-inset-top)]">
        <div className="flex items-center justify-between px-4 py-3">
          <button
            onClick={() => setDrawerOpen(true)}
            className="rounded-xl border border-emerald-100 bg-emerald-50 p-2 text-emerald-700 shadow-sm transition hover:bg-emerald-100"
            aria-label="Open sidebar"
          >
            <FaBars size={18} className="text-slate-900" />
          </button>
          <div className="text-center">
            <h1 className="text-base font-semibold text-slate-900">
              {COMPANY_NAME} — Inventory
            </h1>
            <p className="text-xs font-semibold text-emerald-700">{pageTitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <InternalNotificationBell />
            <InternalChatPanel />
            <button
              onClick={() => setActive("settings")}
              className="rounded-xl border border-emerald-100 bg-emerald-50 p-2 text-emerald-700 shadow-sm transition hover:bg-emerald-100"
            >
              <FaCog size={16} className="text-slate-900" />
            </button>
          </div>
        </div>
      </div>

      {/* Body layout */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 px-3 py-3 lg:gap-4 lg:px-4 lg:py-4">

        {/* Desktop sidebar */}
        <aside className="hidden lg:block shrink-0 lg:sticky lg:top-4 lg:h-[calc(100dvh-2rem)]">
          <InventoryManagementSidebar
            mode="desktop"
            active={active}
            setActive={setActiveFromSidebar}
            onLogout={handleLogout}
            title="RMS"
            subtitle={isStore ? `Store: ${storeName}` : "Inventory Department"}
            sidebarOpen={desktopSidebarOpen}
            setSidebarOpen={setDesktopSidebarOpen}
            isHQ={isHQ}
            isStore={isStore}
            isSingleStore={isSingleStore}
            canReceive={canReceiveAtStore}
            canManageDiscounts={canManageDiscounts}
            canManagePromotions={canManagePromotions}
            hasInventoryTab={hasInventoryTab}
          />
        </aside>

        {/* Mobile drawer */}
        {drawerOpen && (
          <>
            <div
              className="fixed inset-0 bg-black/40 z-[1000] lg:hidden"
              onClick={() => setDrawerOpen(false)}
            />
            <div className="fixed top-0 left-0 z-[1001] lg:hidden h-[100dvh] w-[86vw] max-w-[360px] overflow-y-auto overscroll-contain pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] rounded-r-3xl">
              <InventoryManagementSidebar
                mode="drawer"
                active={active}
                setActive={(k) => { setActiveFromSidebar(k); setDrawerOpen(false); }}
                onLogout={handleLogout}
                title="RMS"
                subtitle={isStore ? `Store: ${storeName}` : "Inventory Department"}
                sidebarOpen={true}
                setSidebarOpen={() => setDrawerOpen(false)}
                isHQ={isHQ}
                isStore={isStore}
                isSingleStore={isSingleStore}
                canReceive={canReceiveAtStore}
                canManageDiscounts={canManageDiscounts}
                canManagePromotions={canManagePromotions}
                hasInventoryTab={hasInventoryTab}
              />
            </div>
          </>
        )}

        {/* Main content */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden lg:gap-4">

          {/* Desktop header */}
          <header className="sticky top-4 z-40 hidden rounded-2xl border border-emerald-100 bg-white/95 px-5 py-3.5 shadow-[0_12px_35px_rgba(6,78,59,0.08)] backdrop-blur-xl lg:block">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                  Inventory Management Panel
                </h1>
                <div className="flex items-center gap-2 mt-0.5">
                  <p className="text-xs font-bold uppercase tracking-[0.15em] text-emerald-700">{pageTitle}</p>
                  {/* Store badge — shows which store this admin manages */}
                  {isStore && (
                    <span className="rounded-full border border-cyan-200 bg-cyan-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-cyan-700">
                      🏪 {storeName}
                    </span>
                  )}
                  {isHQ && (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-emerald-700">
                      🏢 HQ
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
              <InternalNotificationBell />
              <InternalChatPanel />
              <button
                onClick={() => setActive("support")}
                className="rounded-xl border border-emerald-100 bg-emerald-50 p-2.5 text-emerald-700 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-100"
                aria-label="Help and support"
                title="Help & Support"
              >
                <FaQuestionCircle className="text-emerald-700" size={16} />
              </button>
              <button
                onClick={() => setActive("settings")}
                className="rounded-xl border border-emerald-100 bg-emerald-50 p-2.5 text-emerald-700 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-100"
              >
                <FaCog className="text-emerald-700" size={16} />
              </button>
              </div>
            </div>
          </header>

          {/* Page content */}
          <div className="min-h-0 flex-1 overflow-hidden rounded-2xl border border-emerald-100 bg-white/75 shadow-[0_24px_70px_rgba(6,78,59,0.09)] backdrop-blur-xl">
            <main className="h-full min-h-0 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
              <Suspense fallback={<PageLoader />}>{renderPage()}</Suspense>
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}
