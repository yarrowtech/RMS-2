

// import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
// import {
//   FaChartPie,
//   FaBoxes,
//   FaSignOutAlt,
//   FaUsers,
//   FaUsers,
//   FaUserTie,
//   FaUserShield,
//   FaUserCog,
//   FaCashRegister,
//   FaTruck,
//   FaChevronDown,
//   FaChevronRight,
//   FaFileAlt,
//   FaWarehouse,
//   FaStore,
//   FaClipboardList,
//   FaShoppingCart,
//   FaIdBadge,
//   FaLayerGroup,
// } from "react-icons/fa";
// import { PanelLeft, PanelRight, PackageCheck, ArrowLeftRight, Building2, Wrench } from "lucide-react";
// import { FaSitemap } from "react-icons/fa";

// const cn = (...a) => a.filter(Boolean).join(" ");

// function useTilt({ max = 10, scale = 1.02, perspective = 950, disabled = false } = {}) {
//   const ref = useRef(null);
//   const raf = useRef(0);
//   const state = useRef({ x: 0, y: 0 });

//   useEffect(() => {
//     const el = ref.current;
//     if (!el || disabled) return;

//     const onMove = (e) => {
//       const r = el.getBoundingClientRect();
//       const px = (e.clientX - r.left) / r.width;
//       const py = (e.clientY - r.top) / r.height;
//       state.current.x = (py - 0.5) * max * -1;
//       state.current.y = (px - 0.5) * max;
//       el.style.setProperty("--mx", `${px * 100}%`);
//       el.style.setProperty("--my", `${py * 100}%`);
//       if (raf.current) return;
//       raf.current = requestAnimationFrame(() => {
//         raf.current = 0;
//         el.style.transform = `perspective(${perspective}px) rotateX(${state.current.x}deg) rotateY(${state.current.y}deg) scale(${scale})`;
//       });
//     };

//     const onLeave = () => {
//       if (raf.current) cancelAnimationFrame(raf.current);
//       raf.current = 0;
//       el.style.transform = `perspective(${perspective}px) rotateX(0deg) rotateY(0deg) scale(1)`;
//       el.style.setProperty("--mx", "50%");
//       el.style.setProperty("--my", "50%");
//     };

//     el.addEventListener("pointermove", onMove, { passive: true });
//     el.addEventListener("pointerleave", onLeave, { passive: true });
//     return () => {
//       if (raf.current) cancelAnimationFrame(raf.current);
//       raf.current = 0;
//       el.removeEventListener("pointermove", onMove);
//       el.removeEventListener("pointerleave", onLeave);
//     };
//   }, [max, scale, perspective, disabled]);

//   return ref;
// }

// export default function AdminSidebar({
//   mode = "desktop",
//   active,
//   setActive,
//   onLogout,
//   title = "RMS",
//   subtitle = "Admin Module",
//   sidebarOpen = true,
//   setSidebarOpen,
//   isStore = false,      // ← NEW: true for store admins
//   storeName = "",       // ← NEW: store name for display
// }) {
//   const isDrawer   = mode === "drawer";
//   const showText   = sidebarOpen;

//   const [usersOpen,  setUsersOpen]  = useState(false);
//   const [stockOpen,  setStockOpen]  = useState(false);

//   const usersHeaderActive = String(active || "").startsWith("users.");
//   const stockHeaderActive = ["stockAllocation", "purchaseOrders", "grn"].includes(active);

//   useEffect(() => { if (usersHeaderActive) setUsersOpen(true);  }, [usersHeaderActive]);
//   useEffect(() => { if (stockHeaderActive) setStockOpen(true);  }, [stockHeaderActive]);
//   useEffect(() => { if (!sidebarOpen) { setUsersOpen(false); setStockOpen(false); } }, [sidebarOpen]);

//   const userName = useMemo(() => {
//     try {
//       const raw = localStorage.getItem("user") || localStorage.getItem("authUser");
//       if (raw) { const u = JSON.parse(raw); return u?.name || u?.fullName || "User"; }
//     } catch {}
//     return localStorage.getItem("admin_name") || "User";
//   }, []);

//   const headerTiltRef = useTilt({ max: 10, scale: 1.02, perspective: 950, disabled: isDrawer });

//   const ACTIVE_GRAD = "bg-gradient-to-r from-indigo-700 to-slate-800";
//   const ACTIVE_TXT  = "text-slate-50";
//   const ACTIVE_BR   = "border-slate-800/20";

//   const topBtnBase =
//     "group relative w-full flex items-center gap-3 rounded-2xl text-sm font-semibold transition " +
//     "bg-slate-200 border border-slate-300 shadow-sm " +
//     "hover:-translate-y-[2px] hover:shadow-lg active:translate-y-0";

//   const topBtnPad  = sidebarOpen ? "px-4 py-3" : "px-3 py-3 justify-center";

//   const childBtnBase =
//     "w-full flex items-center gap-3 rounded-xl text-sm border shadow-sm " +
//     "hover:-translate-y-[2px] hover:shadow-lg active:translate-y-0 transition-all duration-200";

//   const childBtnPad = sidebarOpen ? "px-4 py-3" : "px-3 py-3 justify-center";

//   const onSelect = useCallback((key) => {
//     setActive(key);
//     if (isDrawer) setSidebarOpen?.(false);
//   }, [isDrawer, setActive, setSidebarOpen]);

//   // Top-level button
//   const topBtn = (key, icon, label) => (
//     <button key={key} type="button" onClick={() => onSelect(key)}
//       className={cn(topBtnBase, topBtnPad,
//         active === key ? cn(ACTIVE_GRAD, ACTIVE_TXT, ACTIVE_BR) : "text-slate-800"
//       )}
//       title={label} aria-label={label}>
//       <span className="text-lg">{icon}</span>
//       {showText && <span className="flex-1 text-left">{label}</span>}
//     </button>
//   );

//   // Child nav item (inside dropdowns)
//   const navItem = (key, icon, label) => (
//     <button key={key} type="button" onClick={() => onSelect(key)}
//       className={cn(childBtnBase, childBtnPad,
//         active === key
//           ? cn(ACTIVE_GRAD, ACTIVE_TXT, "border-slate-800/20")
//           : "bg-white/75 border-slate-200 text-slate-800 hover:bg-white"
//       )}
//       title={label} aria-label={label}>
//       <span className="text-base">{icon}</span>
//       {showText && (
//         <>
//           <span className="flex-1 text-left">{label}</span>
//           <FaChevronRight className="text-xs opacity-60" />
//         </>
//       )}
//     </button>
//   );

//   // Collapsible group
//   const group = (key, icon, label, isOpen, setOpen, children) => (
//     <div className="space-y-2" key={key}>
//       <button type="button"
//         onClick={() => {
//           if (!sidebarOpen && !isDrawer) setSidebarOpen?.(true);
//           setOpen(v => !v);
//         }}
//         className={cn(topBtnBase, topBtnPad,
//           isOpen && showText ? cn(ACTIVE_GRAD, ACTIVE_TXT, ACTIVE_BR) : "text-slate-800"
//         )}>
//         <span className="text-lg">{icon}</span>
//         {showText && (
//           <>
//             <span className="flex-1 text-left">{label}</span>
//             <FaChevronDown className={cn("text-xs transition-transform", isOpen && "rotate-180")} />
//           </>
//         )}
//       </button>
//       {showText && (
//         <div className={cn("space-y-2", sidebarOpen && "pl-3", isOpen ? "block" : "hidden")}>
//           {children}
//         </div>
//       )}
//     </div>
//   );

//   // ── Section label ─────────────────────────────────────────────────────────
//   const sectionLabel = (label) => showText && (
//     <p className="px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-500">
//       {label}
//     </p>
//   );

//   return (
//     <aside className={cn(
//       isDrawer ? "h-[100dvh]" : "h-full",
//       "rounded-3xl border border-slate-300 overflow-hidden",
//       "bg-slate-100/70 backdrop-blur-2xl shadow-[0_30px_90px_rgba(15,23,42,0.18)]",
//       "flex flex-col",
//       isDrawer ? "w-full" : sidebarOpen ? "w-[320px] max-w-[86vw]" : "w-[96px]"
//     )}>

//       {/* ── Header ──────────────────────────────────────────────────────────── */}
//       <div className="relative p-3 shrink-0">
//         <div ref={headerTiltRef}
//           className={cn("rounded-2xl border border-slate-300 bg-white/60 shadow-sm", sidebarOpen ? "p-4" : "p-3")}
//           style={{ backgroundImage: "radial-gradient(800px circle at var(--mx,50%) var(--my,50%), rgba(99,102,241,0.18) 0%, rgba(99,102,241,0) 45%)" }}>
//           <div className={cn("flex items-center", sidebarOpen ? "gap-3" : "justify-center")}>
//             {sidebarOpen && (
//               <div className="min-w-0">
//                 <h2 className="text-sm font-bold text-slate-900 truncate">{title}</h2>
//                 <p className="text-xs font-semibold text-slate-700 truncate">{subtitle}</p>
//               </div>
//             )}
//             <button type="button"
//               onClick={() => { if (isDrawer) return setSidebarOpen?.(false); setSidebarOpen?.(s => !s); }}
//               className={cn("ml-auto grid place-items-center rounded-xl border border-slate-300 bg-slate-200 hover:bg-slate-300 transition h-9 w-9", !sidebarOpen && "ml-0")}
//               aria-label={isDrawer ? "Close sidebar" : "Toggle sidebar"}>
//               {isDrawer ? <span className="text-slate-800 font-black">×</span>
//                 : sidebarOpen ? <PanelLeft size={18} className="text-slate-800" />
//                 : <PanelRight size={18} className="text-slate-800" />}
//             </button>
//           </div>

//           {sidebarOpen && (
//             <div className={cn("mt-4 rounded-xl p-3 shadow-lg shadow-slate-900/15", ACTIVE_GRAD, ACTIVE_TXT)}>
//               <p className="text-sm font-semibold">Welcome, {userName}</p>
//               <p className="text-xs opacity-90">
//                 {isStore ? `🏪 ${storeName}` : "HQ Admin operations ready!"}
//               </p>
//             </div>
//           )}
//         </div>
//       </div>

//       {/* ── Nav ─────────────────────────────────────────────────────────────── */}
//       <nav className="relative z-10 flex-1 min-h-0 px-3 space-y-2 overflow-y-auto overscroll-contain pb-3 [-webkit-overflow-scrolling:touch]">

//         {/* ── STORE ADMIN MENU ────────────────────────────────────────────── */}
//         {isStore && (
//           <>
//             {sectionLabel("Store Overview")}
//             {topBtn("dashboard",   <FaChartPie />,     "Dashboard")}
//             {topBtn("storeStock",  <FaWarehouse />,    "Store Stock")}

//             {sectionLabel("Sales & POS")}
//             {topBtn("storeSales",   <FaFileAlt />,      "Sales Report")}
//             {topBtn("storeCashier", <FaCashRegister />, "Cashier / POS")}
//             {topBtn("storeOrders",  <FaShoppingCart />, "Orders")}

//             {sectionLabel("Staff")}
//             {topBtn("storeStaff",  <FaIdBadge />,      "Staff Management")}
//           </>
//         )}

//         {/* ── HQ ADMIN MENU ───────────────────────────────────────────────── */}
//         {!isStore && (
//           <>
//             {sectionLabel("Setup")}
//             {topBtn("setup", <Wrench size={14}/>, "Stores & Admins")}

//             {sectionLabel("Overview")}
//             {topBtn("dashboard",      <FaChartPie />,  "Dashboard")}

//             {sectionLabel("Inventory")}
//             {topBtn("products",       <FaBoxes />,     "Products")}
//             {topBtn("productMapping", <FaSitemap />,   "Product Mapping")}

//             {/* Stock group */}
//             {group("stock", <FaLayerGroup />, "Stock Management", stockOpen, setStockOpen, <>
//               {navItem("stockAllocation", <ArrowLeftRight size={14} />, "Stock Allocation")}
//               {navItem("purchaseOrders",  <FaClipboardList />,          "Purchase Orders")}
//               {navItem("grn",             <PackageCheck size={14} />,   "GRN / Receiving")}
//             </>)}

//             {sectionLabel("Team")}
//             {/* Users group */}
//             {group("users", <FaUsers />, "Users", usersOpen, setUsersOpen, <>
//               {navItem("users.vendor",           <FaUserTie />,    "Vendor")}
//               {navItem("users.hr",               <FaUserShield />, "HR")}
//               {navItem("users.inventoryManager", <FaUserCog />,    "Inventory Manager")}
//               {navItem("users.cashier",          <FaCashRegister />, "Cashier")}
//               {navItem("users.logistics",        <FaTruck />,      "Logistics")}
//             </>)}

//             {sectionLabel("Analytics")}
//             {topBtn("reports",        <FaFileAlt />,   "Sales Reports")}
//           </>
//         )}

//         <div className="h-6" />
//       </nav>

//       {/* ── Logout ──────────────────────────────────────────────────────────── */}
//       <div className="shrink-0 sticky bottom-0 z-20 p-3 bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
//         <button type="button" onClick={onLogout}
//           className="w-full flex items-center justify-center gap-2 rounded-2xl py-3
//             text-sm font-semibold text-white
//             bg-gradient-to-r from-rose-600 via-red-600 to-rose-600
//             shadow-md hover:brightness-110 active:scale-[0.99] transition-all duration-200">
//           <FaSignOutAlt className="text-base" />
//           {showText && "Logout"}
//         </button>
//       </div>
//     </aside>
//   );
// }

import React, { useEffect, useMemo, useRef, useCallback } from "react";
import {
  FaChartPie,
  FaBoxes,
  FaSignOutAlt,
  FaUsers,
  FaCashRegister,
  FaTruck,
  FaFileAlt,
  FaWarehouse,
  FaStore,
  FaShoppingCart,
  FaIdBadge,
} from "react-icons/fa";
import { PanelLeft, PanelRight, PackageCheck, Building2, Wrench, Shield, DollarSign, Palette, TrendingUp, Network, Factory, Package, LineChart, Megaphone, HeartHandshake, Ruler, LayoutGrid, ClipboardCheck } from "lucide-react";
import { FaSitemap } from "react-icons/fa";
import { useNavigate } from "react-router-dom";
import { getTenantId } from "../../utils/authRedirect.js";

// Departments granted through the multi-store upgrade / HQ Admin Management
// that have a real, dedicated workspace page — but no entry point anywhere
// in this sidebar today. Filtered per-admin against managedDepartments so
// people only see tabs for what they were actually granted. "IT" is
// intentionally excluded: its route currently loops back to this same
// Admin shell (no dedicated page exists yet).
//
// "Inventory" IS included despite the sidebar already having a "Stock
// Allocation" tab under Stock Management — that tab renders
// InventoryManagementCurrentStockList, which is Central-stock-only (no
// per-store breakdown). The real store/branch-wise stock view — with a
// store picker, backed by GET /stock-allocation/store-stock/{store_id} —
// lives in InventoryManagementStockAllocation.jsx, only reachable via
// /inventory. Nothing in this sidebar pointed there until now.
const DEPARTMENT_WORKSPACES = [
  { department: "Inventory",                    path: "/inventory",           icon: Package,     label: "Inventory (store-wise stock)" },
  { department: "Finance",                      path: "/finance",             icon: DollarSign,  label: "Finance" },
  { department: "Logistics",                    path: "/logistics",           icon: FaTruck,     label: "Logistics" },
  { department: "Merchandiser Buyer",           path: "/merchandiser-buyer",  icon: Building2,   label: "Merchandiser Buyer" },
  { department: "Design & Pattern",             path: "/design",              icon: Palette,     label: "Design & Pattern" },
  { department: "Forecast & Analytics",         path: "/forecast-analytics",  icon: LineChart,   label: "Forecast & Analytics" },
  { department: "Third Party",                  path: "/third-party",         icon: Network,     label: "Third Party" },
  { department: "Production & Job Work",        path: "/production",          icon: Factory,     label: "Production & Job Work" },
  { department: "Marketing",                    path: "/marketing",           icon: Megaphone,   label: "Marketing" },
  { department: "Customer CRM",                 path: "/customer-crm",       icon: HeartHandshake, label: "Customer CRM" },
  { department: "Visual Merchandising",         path: "/visual-merchandising", icon: LayoutGrid, label: "Visual Merchandising" },
];

const cn = (...a) => a.filter(Boolean).join(" ");

function useTilt({ max = 10, scale = 1.02, perspective = 950, disabled = false } = {}) {
  const ref = useRef(null);
  const raf = useRef(0);
  const state = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el || disabled) return;

    const onMove = (e) => {
      const r = el.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width;
      const py = (e.clientY - r.top) / r.height;
      state.current.x = (py - 0.5) * max * -1;
      state.current.y = (px - 0.5) * max;
      el.style.setProperty("--mx", `${px * 100}%`);
      el.style.setProperty("--my", `${py * 100}%`);
      if (raf.current) return;
      raf.current = requestAnimationFrame(() => {
        raf.current = 0;
        el.style.transform = `perspective(${perspective}px) rotateX(${state.current.x}deg) rotateY(${state.current.y}deg) scale(${scale})`;
      });
    };

    const onLeave = () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
      el.style.transform = `perspective(${perspective}px) rotateX(0deg) rotateY(0deg) scale(1)`;
      el.style.setProperty("--mx", "50%");
      el.style.setProperty("--my", "50%");
    };

    el.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [max, scale, perspective, disabled]);

  return ref;
}

export default function AdminSidebar({
  mode = "desktop",
  active,
  setActive,
  onLogout,
  title = "RMS",
  subtitle = "Admin Module",
  sidebarOpen = true,
  setSidebarOpen,
  isStore = false,      // ← NEW: true for store admins
  storeName = "",       // ← NEW: store name for display
}) {
  const isDrawer   = mode === "drawer";
  const showText   = sidebarOpen;
  const navigate   = useNavigate();

  // Read fresh on every mount/render, NOT as a prop computed once when
  // Admin.jsx's module first evaluated. Admin.jsx is statically imported in
  // App.jsx and login is a client-side navigate() (no full page reload), so
  // any value read at Admin.jsx's module top-level is frozen at whatever
  // localStorage held before the user ever logged in. Reading it here
  // instead — inside the component function — re-runs on every real mount.
  const managedDepartments = useMemo(() => {
    try {
      const loginData = JSON.parse(localStorage.getItem("admin_login_data") || "{}");
      return Array.isArray(loginData.departments) ? loginData.departments : [];
    } catch {
      return [];
    }
  }, []);

  const departmentWorkspaces = DEPARTMENT_WORKSPACES.filter((w) => managedDepartments.includes(w.department));
  // Citimart-only extra entry point into its own Data Hub — kept OUT of
  // DEPARTMENT_WORKSPACES itself so it never appears for any other tenant;
  // every other tenant's Forecast & Analytics/Inventory nav is unchanged.
  if (getTenantId() === "citimart" && (managedDepartments.includes("Forecast & Analytics") || managedDepartments.includes("Inventory"))) {
    departmentWorkspaces.push({ department: "Citimart Data Hub", path: "/citimart-data-hub", icon: LineChart, label: "Citimart Data Hub" });
  }
  if (getTenantId() === "citimart" && (managedDepartments.includes("Store Ops") || managedDepartments.includes("Forecast & Analytics") || managedDepartments.includes("Inventory"))) {
    departmentWorkspaces.push({ department: "Citimart Store Ops", path: "/citimart-store-ops", icon: TrendingUp, label: "Citimart Store Ops" });
  }

  const userName = useMemo(() => {
    try {
      const raw = localStorage.getItem("user") || localStorage.getItem("authUser");
      if (raw) { const u = JSON.parse(raw); return u?.name || u?.fullName || "User"; }
    } catch {}
    return localStorage.getItem("admin_name") || "User";
  }, []);

  const headerTiltRef = useTilt({ disabled: true });

  const ACTIVE_GRAD = "bg-gradient-to-r from-teal-500 to-cyan-500 shadow-lg shadow-teal-950/35";
  const ACTIVE_TXT  = "text-white";
  const ACTIVE_BR   = "border-teal-200/70";

  const topBtnBase =
    "group relative flex w-full items-center gap-3 rounded-xl border text-[13px] font-semibold transition-colors " +
    "border-transparent bg-transparent hover:border-teal-200/20 hover:bg-teal-300/[0.10]";

  const topBtnPad  = sidebarOpen ? "px-3 py-2.5" : "px-3 py-2.5 justify-center";

  const onSelect = useCallback((key) => {
    setActive(key);
    if (isDrawer) setSidebarOpen?.(false);
  }, [isDrawer, setActive, setSidebarOpen]);

  // Top-level button
  const topBtn = (key, icon, label) => (
    <button key={key} type="button" onClick={() => onSelect(key)}
      className={cn(topBtnBase, topBtnPad,
        active === key ? cn(ACTIVE_GRAD, ACTIVE_TXT, ACTIVE_BR) : "text-cyan-50/85 hover:text-white"
      )}
      title={label} aria-label={label}>
      <span className="text-lg">{icon}</span>
      {showText && <span className="flex-1 text-left">{label}</span>}
    </button>
  );

  // ── Section label ─────────────────────────────────────────────────────────
  const sectionLabel = (label) => showText && (
    <p className="px-2 pb-1 pt-4 text-[9px] font-bold uppercase tracking-[0.18em] text-teal-100/70">
      {label}
    </p>
  );

  return (
    <aside className={cn(
      isDrawer ? "h-[100dvh]" : "h-full",
      "overflow-hidden rounded-2xl border border-teal-300/25",
      "bg-gradient-to-b from-[#082f49] via-[#0f4c5c] to-[#0f766e] shadow-[0_20px_60px_rgba(8,47,73,0.32)]",
      "flex flex-col",
      isDrawer ? "w-full" : sidebarOpen ? "w-[280px] max-w-[86vw]" : "w-[80px]"
    )}>

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <div className="relative p-3 shrink-0">
        <div ref={headerTiltRef}
          className={cn("rounded-xl border border-white/20 bg-white/10 backdrop-blur", sidebarOpen ? "p-3.5" : "p-3")}
          >
          <div className={cn("flex items-center", sidebarOpen ? "gap-3" : "justify-center")}>
            {sidebarOpen && (
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white truncate">{title}</h2>
                <p className="text-[11px] font-medium text-cyan-50/80 truncate">{subtitle}</p>
              </div>
            )}
            <button type="button"
              onClick={() => { if (isDrawer) return setSidebarOpen?.(false); setSidebarOpen?.(s => !s); }}
              className={cn("ml-auto grid h-8 w-8 place-items-center rounded-lg border border-white/20 bg-teal-300/10 text-cyan-50 transition hover:bg-teal-300/20 hover:text-white", !sidebarOpen && "ml-0")}
              aria-label={isDrawer ? "Close sidebar" : "Toggle sidebar"}>
              {isDrawer ? <span className="font-black text-slate-300">×</span>
                : sidebarOpen ? <PanelLeft size={18} className="text-slate-300" />
                : <PanelRight size={18} className="text-slate-300" />}
            </button>
          </div>

          {sidebarOpen && (
            <div className="mt-3 rounded-lg border border-white/15 bg-white/10 p-3 text-white">
              <p className="text-sm font-semibold">Welcome, {userName}</p>
              <p className="text-xs opacity-90">
                {isStore ? `🏪 ${storeName}` : "HQ Admin operations ready!"}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ── Nav ─────────────────────────────────────────────────────────────── */}
      <nav className="relative z-10 min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 pb-3 [-webkit-overflow-scrolling:touch]">

        {/* ── STORE ADMIN MENU ────────────────────────────────────────────── */}
        {isStore && (
          <>
            {sectionLabel("Store Overview")}
            {topBtn("dashboard",   <FaChartPie />,     "Dashboard")}
            {topBtn("storeStock",  <FaWarehouse />,    "Store Stock")}

            {sectionLabel("Sales & POS")}
            {topBtn("storeSales",   <FaFileAlt />,      "Sales Report")}
            {topBtn("storeCashier", <FaCashRegister />, "Cashier / POS")}
            {topBtn("storeOrders",  <FaShoppingCart />, "Orders")}

            {sectionLabel("Staff")}
            {topBtn("storeStaff",  <FaIdBadge />,      "Staff Management")}
          </>
        )}

        {/* ── HQ ADMIN MENU ───────────────────────────────────────────────── */}
        {!isStore && (
          <>
            {sectionLabel("Setup")}
            {topBtn("setup",            <Wrench size={14}/>,          "Stores & Admins")}
            {topBtn("adminManagement",  <Shield size={14}/>,          "Admin Management")}

            {sectionLabel("Overview")}
            {topBtn("dashboard",      <FaChartPie />,  "Dashboard")}
            {topBtn("analyticsHub",   <FaChartPie />,  "Analytics Hub")}
            {topBtn("departmentReports", <LayoutGrid size={14}/>, "Department Reports")}
            {topBtn("tenantDepartments", <Package size={14}/>, "Departments")}
            {topBtn("vendorOverview", <FaUsers />,      "Vendor Overview")}
            {topBtn("allowanceApprovals", <Ruler size={14}/>, "Allowance Approvals")}

            {sectionLabel("Inventory")}
            {topBtn("products",       <FaBoxes />,     "Products")}
            {topBtn("productMapping", <FaSitemap />,   "Product Mapping")}
            {topBtn("storeInventory", <Package size={14} />, "Store-wise Inventory")}
            {topBtn("stockTake",      <ClipboardCheck size={14} />, "Stock Take")}

            {/* "Stock Allocation" removed — Store-wise Inventory above covers
                Central + every branch already. "GRN / Receiving" links to
                the real /grn page, but ONLY when Inventory is granted — /grn
                is itself gated by DepartmentRouteGuard department="Inventory",
                so showing it unconditionally would dead-end any HQ admin
                without that department (bounced straight back to /admin). */}
            {managedDepartments.includes("Inventory") && (
              <button type="button" onClick={() => navigate("/grn")}
                className={cn(topBtnBase, topBtnPad, "text-cyan-50/85 hover:text-white")}
                title="GRN / Receiving" aria-label="GRN / Receiving">
                <PackageCheck size={14} />
                {showText && <span className="flex-1 text-left">GRN / Receiving</span>}
              </button>
            )}

            {departmentWorkspaces.length > 0 && (
              <>
                {sectionLabel("Departments")}
                {departmentWorkspaces.map(({ department, icon }) => (
                  <button key={department} type="button" onClick={() => onSelect(`departmentReports:${department}`)}
                    className={cn(topBtnBase, topBtnPad, active === `departmentReports:${department}` ? cn(ACTIVE_GRAD, ACTIVE_TXT, ACTIVE_BR) : "text-cyan-50/85 hover:text-white")}
                    title={`${department} reports`} aria-label={`${department} reports`}>
                    {React.createElement(icon, { size: 16 })}
                    {showText && <span className="flex-1 text-left">{department}</span>}
                  </button>
                ))}
              </>
            )}

            {sectionLabel("Analytics")}
            {topBtn("reports",        <FaFileAlt />,   "Sales Reports")}
          </>
        )}

        <div className="h-6" />
      </nav>

      {/* ── Logout ──────────────────────────────────────────────────────────── */}
      <div className="sticky bottom-0 z-20 shrink-0 border-t border-teal-200/20 bg-[#062b3c]/35 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <button type="button" onClick={onLogout}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200/30 bg-rose-500/15 py-2.5 text-[13px] font-semibold text-rose-100 transition hover:bg-rose-500/25 hover:text-white">
          <FaSignOutAlt className="text-base" />
          {showText && "Logout"}
        </button>
      </div>
    </aside>
  );
}
