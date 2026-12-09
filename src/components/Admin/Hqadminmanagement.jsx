import { API_BASE_URL as APP_API_URL } from "../../config/api.js";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Plus, Eye, Trash2, Lock, Unlock, Search,
  CheckCircle, XCircle, Clock, X, AlertCircle,
  Users, Shield, UserPlus, Pencil, CreditCard, CalendarClock, ArrowUpRight, UploadCloud,
  ShieldCheck, ShieldAlert, ShieldQuestion, Upload, ExternalLink, ListChecks, Mail, EyeOff,
  MessageCircle, Settings2,
} from "lucide-react";
import toast from "react-hot-toast";
import BulkStaffImportModal from "../../utils/BulkStaffImportModal.jsx";
import StaffLoginsPanel from "./StaffLoginsPanel.jsx";

const API   = APP_API_URL;

const formatApiError = (detail, fallback = "Request failed") => {
  if (Array.isArray(detail)) {
    const messages = detail
      .map((entry) => {
        const field = Array.isArray(entry?.loc)
          ? entry.loc.filter((part) => part !== "body").join(".")
          : "";
        const message = entry?.msg || "Invalid value";
        return field ? `${field}: ${message}` : message;
      })
      .filter(Boolean);

    return messages.join("; ") || fallback;
  }

  if (typeof detail === "string" && detail.trim()) return detail;
  if (detail && typeof detail === "object" && typeof detail.message === "string") {
    return detail.message;
  }

  return fallback;
};

const api = async (path, opts = {}) => {
  const token = localStorage.getItem("admin_token") || "";
  const res   = await fetch(`${API}${path}`, {
    headers: {
      Authorization:  `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(formatApiError(data.detail, "Request failed"));
  return data;
};

// ── Static config that's genuinely static (colors, groupings, presets) ────────
// The department LIST itself is no longer hardcoded here — it now comes from
// GET /hq/departments so backend and frontend can never drift apart the way
// they did before (backend only had Cashier/Store Admin at the store level;
// frontend matched it exactly because both were hand-written separately).

const DEPT_COLOR_BY_ID = {
  "Inventory":                    "indigo",
  "Merchandiser Buyer":           "violet",
  "HR":                           "pink",
  "Finance":                      "emerald",
  "Logistics":                    "amber",
  "IT":                           "cyan",
  "Design & Pattern":             "rose",
  "Forecast & Analytics":         "violet",
  "Third Party":                  "slate",
  "Production & Job Work":        "fuchsia",
  "Marketing":                    "teal",
  "Customer CRM":                 "cyan",
  "Visual Merchandising":         "fuchsia",
  "Cashier":                      "orange",
  "Inventory (Store)":            "indigo",
  "Finance (Store)":              "emerald",
  "HR (Store)":                   "pink",
  "Store Management":             "teal",
  // Legacy alias some existing records may still carry
  "Store":                        "teal",
};

const DEPT_LABEL_OVERRIDES = {};

// Hover tooltip text — most departments are self-explanatory, but these
// two are commonly assumed to be linked when they're actually independent
// (a manufacturer needs only Job Work; Job Work has its own fabric buying
// built in and never depends on Buyer; a trader who doesn't manufacture
// needs only Buyer). Worth spelling out at the point of selection.
const DEPT_HINT_BY_ID = {
  "Merchandiser Buyer":    "Buying finished/trade goods to resell. Independent of Production & Job Work.",
  "Production & Job Work": "Manufacturing via job workers — includes its own fabric buying. Doesn't need Merchandiser Buyer.",
};

// `desc` is shown as a hover tooltip (title attr) on each permission
// checkbox in both the Add Admin and Edit Permissions pickers below, so HQ
// doesn't have to guess what a tab actually unlocks before granting it.
const PERMISSIONS = [
  { id:"inventory",       label:"Inventory",         group:"Operations", desc:"View and manage the central product catalogue — add/edit products, barcodes, categories." },
  { id:"purchase_orders", label:"Purchase Orders",   group:"Operations", desc:"Raise and track purchase orders sent to vendors." },
  { id:"grn",             label:"GRN / Receiving",   group:"Operations", desc:"Record Goods Receipt Notes when stock physically arrives from a vendor." },
  { id:"grc",             label:"GRC",               group:"Operations", desc:"Create/approve Goods Return Challans for stock sent back to a vendor." },
  { id:"vendors",         label:"Vendors",           group:"Operations", desc:"Add/edit vendor records and their contact & payment details." },
  { id:"stock_allocation",label:"Stock Allocation",  group:"Operations", desc:"Allocate central stock out to specific stores." },
  { id:"stock_transfer",  label:"Stock Transfer",    group:"Operations", desc:"Dispatch and receive stock transfers between stores/central warehouse." },
  { id:"job_work",        label:"Production & Job Work", group:"Operations", desc:"Manage manufacturing batches run through job workers, including fabric buying for them." },
  { id:"mbuyer",          label:"Merchandiser Buyer",group:"Operations", desc:"Buy already-finished/trade goods for resale — separate from in-house Production." },
  // Tenant-wide, not store-scoped like everything else here — a store admin
  // granted either of these can set something that goes live at EVERY
  // store in the tenant, not just their own. Deliberately spelled out in
  // the label itself since these checkboxes sit in the same grid as every
  // ordinary store-scoped permission, with no other visual distinction.
  // Two separate permissions, independently grantable — HQ may give an
  // admin one, both, or neither.
  { id:"discount_manager",   label:"Discount Manager (ALL stores)", group:"Operations", desc:"⚠️ Tenant-wide. Set/remove a per-product discount — applies at every store in the tenant, not just this admin's own store." },
  { id:"promotions_manager", label:"Promotions (ALL stores)",       group:"Operations", desc:"⚠️ Tenant-wide. Create/edit bundle & barcode promotions — applies at every store in the tenant, not just this admin's own store." },
  { id:"cashier",         label:"Cashier / POS",     group:"Store",   desc:"Use the Cashier billing screen to ring up sales at this admin's store. Works offline for up to 12 hours after the last successful login check." },
  { id:"store_stock",     label:"Store Stock",       group:"Store",   desc:"View and adjust the stock quantities physically held at this admin's own store." },
  { id:"sales",           label:"Sales Reports",     group:"Store",   desc:"View this store's sales history and totals." },
  { id:"hr",              label:"HR",                group:"Admin",   desc:"Manage staff records, attendance, and HR data." },
  { id:"finance",         label:"Finance",           group:"Admin",   desc:"View/manage finance records — ledgers, dues, settlements." },
  { id:"logistics",       label:"Logistics",         group:"Admin",   desc:"Manage shipment/courier and delivery logistics." },
  { id:"reports",         label:"Reports",           group:"Admin",   desc:"View cross-department analytics/reporting dashboards (HQ-scoped only)." },
  { id:"user_management", label:"User Management",   group:"Admin",   desc:"Create/edit/remove other admin or staff accounts." },
  { id:"assign_tasks",    label:"Assign Tasks to Team", group:"Admin", desc:"Create and assign internal tasks to other team members." },
  { id:"marketing",       label:"Marketing",         group:"Growth",  desc:"Manage marketing campaigns and content." },
  { id:"customer_crm",    label:"Customer CRM",      group:"Growth",  desc:"Manage customer records, follow-ups, feedback, segments, lucky draw & coupons. At store scope, can be narrowed further with the CRM tab checklist below." },
  { id:"visual_merchandising", label:"Visual Merchandising", group:"Growth", desc:"Manage in-store visual merchandising plans and floor layouts." },
];

// Customer CRM's own internal tabs — shown as a separate checklist (not part
// of the Operations/Store/Admin groups above) only once "Customer CRM" is
// among the selected departments. Leaving all of these unticked means "every
// tab" (today's behaviour, unchanged); ticking any of them narrows that
// admin down to exactly the ones ticked. See customer_crm_routes.py's
// CRM_TAB_PERMISSIONS for the backend side — the ids below must match it.
const CRM_TAB_PERMISSIONS = [
  { id: "crm_customers",   label: "Customers" },
  { id: "crm_followups",   label: "Follow-ups" },
  { id: "crm_feedback",    label: "Feedback" },
  { id: "crm_segments",    label: "Segments" },
  { id: "crm_lucky_draw",  label: "Lucky Draw" },
  { id: "crm_coupons",     label: "Coupons" },
];

// Quick permission presets — still a frontend-only UX convenience; the
// backend enforces whatever ends up in the saved `permissions` array
// regardless of how it got there (preset click, department default, or
// manual checkbox).
const PRESETS = {
  "Inventory Manager": ["inventory","stock_allocation","stock_transfer","reports"],
  "Production Manager": ["inventory","job_work","reports"],
  "Buyer":             ["purchase_orders","vendors","mbuyer","reports"],
  "Store Manager":     ["cashier","store_stock","sales","reports"],
  "Finance":           ["finance","reports"],
  "Marketing Lead":    ["marketing","sales","reports"],
  "CRM Lead":          ["customer_crm","marketing","sales","reports"],
  "Full HQ Access":    ["inventory","purchase_orders","grn","grc","vendors","stock_allocation","stock_transfer","job_work","mbuyer","hr","finance","logistics","marketing","reports","user_management"],
};

const DEPT_COLOR = {
  indigo:"bg-indigo-100 text-indigo-700", violet:"bg-violet-100 text-violet-700",
  pink:"bg-pink-100 text-pink-700",       emerald:"bg-emerald-100 text-emerald-700",
  amber:"bg-amber-100 text-amber-700",    cyan:"bg-cyan-100 text-cyan-700",
  rose:"bg-rose-100 text-rose-700",       blue:"bg-blue-100 text-blue-700",
  slate:"bg-slate-100 text-slate-600",    orange:"bg-orange-100 text-orange-700",
  teal:"bg-teal-100 text-teal-700",          fuchsia:"bg-fuchsia-100 text-fuchsia-700",
};

const TOOL_TILE_COLOR = {
  indigo:  { icon: "bg-indigo-100 text-indigo-600",   hover: "hover:bg-indigo-50/60 hover:border-indigo-300" },
  sky:     { icon: "bg-sky-100 text-sky-600",         hover: "hover:bg-sky-50/60 hover:border-sky-300" },
  amber:   { icon: "bg-amber-100 text-amber-600",     hover: "hover:bg-amber-50/60 hover:border-amber-300" },
  emerald: { icon: "bg-emerald-100 text-emerald-600", hover: "hover:bg-emerald-50/60 hover:border-emerald-300" },
  fuchsia: { icon: "bg-fuchsia-100 text-fuchsia-600", hover: "hover:bg-fuchsia-50/60 hover:border-fuchsia-300" },
  rose:    { icon: "bg-rose-100 text-rose-600",       hover: "hover:bg-rose-50/60 hover:border-rose-300" },
  teal:    { icon: "bg-teal-100 text-teal-600",       hover: "hover:bg-teal-50/60 hover:border-teal-300" },
};

const INP = "w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400 transition bg-white";
const LBL = "block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5";

const EMPTY_FORM = {
  name:"", email:"", phone:"",
  scope:"hq",   // "hq" | "store" — explicit now, chosen by the person creating
                // the admin, NOT inferred from which department checkbox is
                // clicked. Departments like "Inventory" exist at both levels
                // under the identical name (same frontend route either way —
                // the page itself branches on localStorage.store_id), so a
                // department string alone can no longer tell us the scope.
  managedDepartments:[], permissions:[], store_id:"",
  division:"", section:"", floor:"", is_department_head:false,
};

function deptLabel(id) {
  return DEPT_LABEL_OVERRIDES[id] || id;
}

function deptColor(id) {
  return DEPT_COLOR_BY_ID[id] || "slate";
}

// ══════════════════════════════════════════════════════════════════════════════
// ADD ADMIN MODAL
// ══════════════════════════════════════════════════════════════════════════════
// Distinct previously-typed values for one store, so Division/Section/Floor
// stay consistent instead of every admin spelling "Menswear" differently.
function orgValuesForStore(admins, storeId, key) {
  if (!storeId) return [];
  return [...new Set(
    admins
      .filter((a) => a.store_id === storeId && a[key])
      .map((a) => a[key])
  )].sort();
}

function AddAdminModal({ onClose, onCreated, stores = [], deptConfig, admins = [], enabledDepartments = null }) {
  const [form,   setForm]   = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const divisionOptions = orgValuesForStore(admins, form.store_id, "division");
  const sectionOptions  = orgValuesForStore(admins, form.store_id, "section");
  const floorOptions    = orgValuesForStore(admins, form.store_id, "floor");

  const hqDepartments      = deptConfig?.hq_departments    || [];
  const storeDepartments   = deptConfig?.store_departments || [];
  const defaultPermsByDept = deptConfig?.store_department_default_permissions || {};

  const selectedDepts = form.managedDepartments;
  const isStoreScope  = form.scope === "store";

  // Switching Level clears department selections that don't exist at the
  // new level (e.g. "Merchandiser Buyer" isn't valid at store scope), and
  // resets store_id when moving away from store scope.
  const setScope = (scope) => {
    setForm(f => {
      const validDepts = scope === "hq" ? hqDepartments : storeDepartments;
      return {
        ...f,
        scope,
        managedDepartments: f.managedDepartments.filter(d => validDepts.includes(d)),
        store_id: scope === "hq" ? "" : f.store_id,
      };
    });
  };

  const toggleDept = (id) => {
    setForm(f => {
      const cur = f.managedDepartments;
      const alreadySelected = cur.includes(id);
      const nextDepts = alreadySelected ? cur.filter(d => d !== id) : [...cur, id];

      // Auto-apply suggested default permissions the first time a
      // department is picked at STORE scope (only if no permissions
      // chosen yet, so we never clobber something already customized).
      let nextPerms = f.permissions;
      if (!alreadySelected && f.scope === "store" && f.permissions.length === 0) {
        const suggested = defaultPermsByDept[id];
        if (suggested) nextPerms = suggested;
      }

      return {
        ...f,
        managedDepartments: nextDepts,
        permissions: nextPerms,
      };
    });
  };

  const togglePerm = (id) => {
    setForm(f => {
      const cur = f.permissions;
      return {
        ...f,
        permissions: cur.includes(id) ? cur.filter(p=>p!==id) : [...cur, id],
      };
    });
  };

  const applyPreset = (presetPerms) => {
    setForm(f => ({ ...f, permissions: presetPerms }));
  };

  const validate = () => {
    const e = {};
    if (!form.name.trim())                e.name  = "Name is required";
    if (!form.email.trim())               e.email = "Email is required";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      e.email = "Enter a valid email address, for example name@example.com";
    }
    if (!form.managedDepartments.length)  e.depts = "Select at least one department";
    if (isStoreScope && !form.store_id)   e.store = "Select a store/branch for a store-level admin";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate()) return;
    try {
      setSaving(true);
      await api("/hq/admins", {
        method: "POST",
        body:   JSON.stringify({
          name:               form.name.trim(),
          email:              form.email.trim(),
          phone:              form.phone.trim(),
          scope:              form.scope,
          managedDepartments: form.managedDepartments,
          permissions:        form.permissions,
          store_id:           isStoreScope ? form.store_id : null,
          division:           form.division.trim(),
          section:            form.section.trim(),
          floor:              form.floor.trim(),
          is_department_head: form.is_department_head,
        }),
      });
      toast.success(`Admin created! Setup email sent to ${form.email}`);
      // Cashier is a shared login used across every physical POS terminal
      // at the store, so individual tab access (Dashboard/Finance/Reports)
      // can't be set here — it has to be assigned per-device, after each
      // terminal has signed in at least once. Flag that follow-up now,
      // while it's still top of mind, instead of leaving it undiscoverable.
      if (isStoreScope && form.managedDepartments.includes("Cashier")) {
        toast(
          "This Cashier login will be shared across every POS terminal at the store. Open the POS on each machine, then use Admin Management → POS Terminal Access to grant Supervisor access to selected terminals.",
          { duration: 9000, icon: "ℹ️" }
        );
      }
      onCreated();
      onClose();
    } catch (e) { toast.error(e.message); }
    finally { setSaving(false); }
  };

  const permGroups = ["Operations","Store","Admin"];

  // Flatten stores + branches
  const storeOptions = stores.flatMap(s => [
    { id:s.id, label:`🏪 ${s.name} (${s.code})`, type:"store" },
    ...(s.branches||[]).map(b => ({ id:b.id, label:`  🌿 ${b.name} (${b.code})`, type:"branch" })),
  ]);

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5" style={{zIndex:99999,position:"fixed",top:0,left:0,right:0,bottom:0}}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col" style={{maxHeight:"88dvh",overflow:"hidden"}}>

        {/* Header */}
        <div className="bg-gradient-to-r from-slate-800 to-slate-900 px-6 py-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-400/20 flex items-center justify-center">
              <UserPlus className="w-5 h-5 text-indigo-300"/>
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Add Admin</h2>
              <p className="text-xs text-slate-400">Creates an account and sends setup email</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-2 rounded-lg hover:bg-white/10 transition">
            <X className="w-5 h-5"/>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5" style={{flex:1,overflowY:"auto",minHeight:0}}>

          {/* Basic info */}
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className={LBL}>Full Name *</label>
              <input className={`${INP} ${errors.name?"border-red-400":""}`}
                value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))}
                placeholder="e.g. Rahul Sharma"/>
              {errors.name && <p className="mt-1 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3"/>{errors.name}</p>}
            </div>
            <div>
              <label className={LBL}>Email *</label>
              <input type="email" className={`${INP} ${errors.email?"border-red-400":""}`}
                value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))}
                placeholder="admin@company.com"/>
              {errors.email && <p className="mt-1 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3"/>{errors.email}</p>}
            </div>
            <div>
              <label className={LBL}>Phone</label>
              <input className={INP} value={form.phone} onChange={e=>setForm(f=>({...f,phone:e.target.value}))}
                placeholder="+91 98765 43210"/>
            </div>
          </div>

          {/* Level (scope) — explicit choice, no longer inferred from
              which department checkbox gets clicked */}
          <div>
            <label className={LBL}>Level *</label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setScope("hq")}
                className={`flex-1 px-4 py-2.5 rounded-xl border text-sm font-bold transition-all ${
                  form.scope === "hq"
                    ? "border-indigo-400 bg-indigo-50 text-indigo-700"
                    : "border-slate-200 text-slate-500 hover:border-slate-300 bg-white"
                }`}>
                🏢 HQ Admin
              </button>
              <button type="button" onClick={() => setScope("store")}
                className={`flex-1 px-4 py-2.5 rounded-xl border text-sm font-bold transition-all ${
                  form.scope === "store"
                    ? "border-teal-400 bg-teal-50 text-teal-700"
                    : "border-slate-200 text-slate-500 hover:border-slate-300 bg-white"
                }`}>
                🏪 Store Admin
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Some departments (Inventory, Finance, HR) exist at both levels — same page, same department name,
              but scoped to central stock at HQ or to one store's stock/till when created as a Store Admin.
            </p>
          </div>

          {/* Department selection — picklist depends on the Level chosen above */}
          <div>
            <label className={LBL}>Departments * <span className="text-slate-400 font-normal normal-case tracking-normal">— determines what they can access</span></label>
            {errors.depts && <p className="mb-2 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3"/>{errors.depts}</p>}

            {!deptConfig ? (
              <div className="text-xs text-slate-400 py-4 text-center">Loading departments…</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {(isStoreScope ? storeDepartments : hqDepartments).map(deptId => {
                  const active = selectedDepts.includes(deptId);
                  const color  = deptColor(deptId);
                  const locked = !isStoreScope && Array.isArray(enabledDepartments) && !enabledDepartments.includes(deptId);
                  // NOTE: Tailwind scans source for complete, literal class
                  // strings at build time — `border-${accent}-400` would
                  // never get generated into the CSS bundle. Use full
                  // static strings per scope instead.
                  const activeBorderCls = isStoreScope ? "border-teal-400"        : "border-indigo-400";
                  const checkboxCls     = isStoreScope ? "bg-teal-500 border-teal-500" : "bg-indigo-500 border-indigo-500";
                  return (
                    <button key={deptId} type="button" disabled={locked} onClick={() => toggleDept(deptId)}
                      title={locked ? "Not unlocked for this business yet — enable it under Admin Panel → Departments." : DEPT_HINT_BY_ID[deptId]}
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold text-left transition-all flex items-center gap-2 ${
                        locked ? "border-slate-100 text-slate-300 bg-slate-50 cursor-not-allowed" :
                        active ? `${activeBorderCls} ${DEPT_COLOR[color]}` : "border-slate-200 text-slate-600 hover:border-slate-300 bg-white"
                      }`}>
                      <div className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${active && !locked ? checkboxCls : "border-slate-300"}`}>
                        {active && !locked && <CheckCircle className="w-3 h-3 text-white"/>}
                      </div>
                      {deptLabel(deptId)}{locked && <Lock className="w-3 h-3 ml-auto shrink-0"/>}
                    </button>
                  );
                })}
              </div>
            )}

            {!isStoreScope && (hqDepartments.includes("Merchandiser Buyer") || hqDepartments.includes("Production & Job Work")) && (
              <p className="mt-2 text-[11px] text-slate-400">
                💡 Merchandiser Buyer (trade goods) and Production &amp; Job Work (manufacturing — has its own fabric buying) are independent. Pick based on what this retailer actually does, not both by default.
              </p>
            )}

            {isStoreScope && (
              <p className="mt-2 text-[11px] text-slate-400">
                Each store department gets its own permission set — e.g. an Inventory admin at this store can
                receive stock transfers; a Cashier cannot, unless also given that permission below.
              </p>
            )}
          </div>

          {/* Customer CRM tabs — store-scope only; an HQ-scope admin always
              gets full CRM access by design (see admin_crm_tabs backend
              logic), so this picker would have no effect for them. */}
          {isStoreScope && selectedDepts.includes("Customer CRM") && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <p className={LBL}>Customer CRM tabs <span className="text-slate-400 font-normal normal-case tracking-normal">— untick any this admin shouldn't use; leaving all as-is gives full access</span></p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CRM_TAB_PERMISSIONS.map(tab => {
                  const active = form.permissions.includes(tab.id);
                  return <button key={tab.id} type="button" onClick={() => togglePerm(tab.id)}
                    className={`flex items-center gap-3 rounded-xl border p-3 text-left text-sm font-semibold transition ${active ? "border-indigo-300 bg-indigo-50 text-indigo-800" : "border-slate-200 text-slate-600 hover:border-indigo-200"}`}>
                    <span className={`flex h-4 w-4 items-center justify-center rounded border ${active ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300"}`}>
                      {active && <CheckCircle className="h-3 w-3"/>}
                    </span>
                    {tab.label}
                  </button>;
                })}
              </div>
            </div>
          )}

          {/* Org placement — purely descriptive, doesn't affect access.
              Division/Section/Floor/Head are all store-level concepts — an
              HQ department usually has just one or two people anyway, so
              there's nothing to designate a "head" among. */}
          {isStoreScope && selectedDepts.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <p className={LBL}>Org placement <span className="text-slate-400 font-normal normal-case tracking-normal">— optional, for org structure only</span></p>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={LBL}>Division</label>
                  <input className={INP} list="division-options" value={form.division} onChange={e=>setForm(f=>({...f,division:e.target.value}))} placeholder="e.g. Menswear" />
                  <datalist id="division-options">{divisionOptions.map(v => <option key={v} value={v} />)}</datalist>
                </div>
                <div>
                  <label className={LBL}>Section</label>
                  <input className={INP} list="section-options" value={form.section} onChange={e=>setForm(f=>({...f,section:e.target.value}))} placeholder="e.g. Billing" />
                  <datalist id="section-options">{sectionOptions.map(v => <option key={v} value={v} />)}</datalist>
                </div>
                <div>
                  <label className={LBL}>Floor</label>
                  <input className={INP} list="floor-options" value={form.floor} onChange={e=>setForm(f=>({...f,floor:e.target.value}))} placeholder="e.g. Ground Floor" />
                  <datalist id="floor-options">{floorOptions.map(v => <option key={v} value={v} />)}</datalist>
                </div>
              </div>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input type="checkbox" checked={form.is_department_head} onChange={e=>setForm(f=>({...f,is_department_head:e.target.checked}))} className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-400" />
                <span className="text-sm font-semibold text-slate-700">Make head of {deptLabel(selectedDepts[0])}</span>
              </label>
              {form.is_department_head && <p className="text-[11px] text-amber-600">This replaces the current head of {deptLabel(selectedDepts[0])}, if there is one.</p>}
            </div>
          )}

          {/* Store assignment — only when Level = Store */}
          {isStoreScope && (
            <div className="bg-teal-50 border border-teal-200 rounded-xl p-4">
              <label className={LBL + " text-teal-800"}>Assign to Store / Branch *</label>
              {errors.store && <p className="mb-2 text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3"/>{errors.store}</p>}
              <select className={INP} value={form.store_id} onChange={e=>setForm(f=>({...f,store_id:e.target.value}))}>
                <option value="">— Select store or branch —</option>
                {storeOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </div>
          )}

          {/* Permissions */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className={LBL}>Permissions</label>
              <div className="flex flex-wrap gap-1">
                {Object.entries(PRESETS).map(([name, perms]) => (
                  <button key={name} type="button" onClick={() => applyPreset(perms)}
                    className="px-2 py-1 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition">
                    {name}
                  </button>
                ))}
              </div>
            </div>
            <p className="mb-2 text-[11px] text-slate-400">💡 Hover any tab below for what it unlocks. Unless marked "ALL stores", a permission only applies at this admin's own store/branch.</p>
            {permGroups.map(group => (
              <div key={group} className="mb-3">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5">{group}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {PERMISSIONS.filter(p=>p.group===group).map(perm => {
                    const active = form.permissions.includes(perm.id);
                    return (
                      <button key={perm.id} type="button" onClick={() => togglePerm(perm.id)} title={perm.desc}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold text-left transition-all flex items-center gap-2 ${
                          active ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300 bg-white"
                        }`}>
                        <div className={`w-3 h-3 rounded border flex items-center justify-center shrink-0 ${active?"bg-indigo-500 border-indigo-500":"border-slate-300"}`}>
                          {active && <CheckCircle className="w-2.5 h-2.5 text-white"/>}
                        </div>
                        {perm.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {(form.permissions.includes("discount_manager") || form.permissions.includes("promotions_manager")) && (
              <p className="mt-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                ⚠️ {form.permissions.includes("discount_manager") && form.permissions.includes("promotions_manager")
                  ? "Discount Manager and Promotions are"
                  : form.permissions.includes("discount_manager") ? "Discount Manager is" : "Promotions is"} tenant-wide — this admin's changes will go live at every store in the tenant, not just their own.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-100 flex gap-3" style={{flexShrink:0}}>
          <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Cancel</button>
          <button onClick={handleSave} disabled={saving}
            className="flex-1 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50 flex items-center justify-center gap-2">
            {saving
              ? <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"/>Creating…</>
              : "Create Admin & Send Email"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// VIEW ADMIN MODAL
// ══════════════════════════════════════════════════════════════════════════════
function EditPermissionsModal({ admin, onClose, onSaved, deptConfig, admins = [], stores = [], enabledDepartments = null }) {
  const [permissions, setPermissions] = useState([...(admin.permissions || [])]);
  // Filtered against the real checkbox options right away, not just at
  // save time — an invalid leftover value (anything that's neither a
  // real department option nor "HQ" itself) would otherwise inflate the
  // "N selected" count above the checkboxes without ever showing up as a
  // ticked box anywhere. "HQ" is deliberately always kept if present —
  // it's not an operational department, it's Admin Panel access, shown
  // as its own separate toggle above, not one of these checkboxes.
  const initialAvailableDepartments = admin.scope === "store"
    ? deptConfig?.store_departments
    : deptConfig?.hq_departments;
  const [departments, setDepartments] = useState(() =>
    // deptConfig can still be null on first mount if this modal opens
    // before it's finished loading — filtering against an empty list in
    // that case would wrongly wipe out this admin's real, valid
    // departments too, not just an invalid leftover. Only filter once the
    // real options list has actually arrived; otherwise keep the raw
    // value as-is (save-time filtering below still runs regardless).
    initialAvailableDepartments
      ? (admin.managedDepartments || []).filter((d) => d === "HQ" || initialAvailableDepartments.includes(d))
      : [...(admin.managedDepartments || [])]
  );
  const [division, setDivision] = useState(admin.division || "");
  const [section, setSection] = useState(admin.section || "");
  const [floor, setFloor] = useState(admin.floor || "");
  const [isHead, setIsHead] = useState(Boolean(admin.is_department_head));
  // Reassigning the store this admin belongs to — the login stays the same,
  // only which store it's scoped to changes. Separate from the department/
  // permission fields above (and from PATCH /hq/admins/{id}), saved via its
  // own PUT /hq/store-admins/{id} call so a store move can't accidentally
  // get bundled with — or blocked by — an access-permission validation error.
  const [storeId, setStoreId] = useState(admin.store_id || "");
  const [storeSaving, setStoreSaving] = useState(false);
  const storeOptions = stores.flatMap(s => [
    { id: s.id, label: `🏪 ${s.name} (${s.code})` },
    ...(s.branches || []).map(b => ({ id: b.id, label: `  🌿 ${b.name} (${b.code})` })),
  ]);
  const saveStore = async () => {
    if (!storeId || storeId === admin.store_id) return;
    try {
      setStoreSaving(true);
      await api(`/hq/store-admins/${admin.id}`, { method: "PUT", body: JSON.stringify({ store_id: storeId }) });
      toast.success(`${admin.name} moved to the selected store.`);
      await onSaved();
    } catch (e) {
      toast.error(e.message || "Could not change store.");
    } finally {
      setStoreSaving(false);
    }
  };
  const divisionOptions = orgValuesForStore(admins, admin.store_id, "division");
  const sectionOptions  = orgValuesForStore(admins, admin.store_id, "section");
  const floorOptions    = orgValuesForStore(admins, admin.store_id, "floor");
  const [saving, setSaving] = useState(false);

  const availableDepartments = admin.scope === "store"
    ? (deptConfig?.store_departments || [])
    : (deptConfig?.hq_departments || []);

  const toggle = (id) => setPermissions(current =>
    current.includes(id) ? current.filter(p => p !== id) : [...current, id]
  );

  const toggleDepartment = (id) => setDepartments(current =>
    current.includes(id) ? current.filter(department => department !== id) : [...current, id]
  );

  const save = async () => {
    if (!departments.length) {
      toast.error("Select at least one department for this admin.");
      return;
    }
    // The initial `departments` state is seeded straight from whatever
    // this admin's managedDepartments already held (see useState above) —
    // including a stale/invalid leftover value like the old "HQ"
    // placeholder some tenants' first admin was created with. There's no
    // checkbox for "HQ" among these department options — it's Admin
    // Panel access, toggled separately above — so any OTHER invalid
    // leftover value would otherwise silently ride along in every save
    // and get rejected by the backend's own validation. "HQ" is kept
    // deliberately; everything else is filtered to real, selectable
    // departments only.
    const cleanDepartments = departments.filter((d) => d === "HQ" || availableDepartments.includes(d));
    if (!cleanDepartments.filter((d) => d !== "HQ").length) {
      toast.error("Select at least one department for this admin.");
      return;
    }
    try {
      setSaving(true);
      await api(`/hq/admins/${admin.id}`, {
        method: "PATCH",
        body: JSON.stringify({ permissions, managedDepartments: cleanDepartments, division, section, floor, is_department_head: isHead }),
      });
      toast.success(`Access updated for ${admin.name}`);
      await onSaved();
      onClose();
    } catch (e) {
      toast.error(e.message || "Could not update permissions");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4" style={{zIndex:99999}}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900">Edit Admin Access</h2>
            <p className="text-xs text-slate-500 mt-0.5">{admin.name} · {admin.email}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-1"><X className="w-4 h-4"/></button>
        </div>
        <div className="p-6 overflow-y-auto">
          {admin.scope === "store" && (
            <section className="mb-6 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <p className="text-xs font-black uppercase tracking-widest text-slate-500">Store</p>
              <p className="mt-1 mb-3 text-xs text-slate-400">Moves this same login to a different store — departments/permissions below stay as they are.</p>
              <div className="flex gap-2">
                <select className={`${INP} flex-1`} value={storeId} onChange={e => setStoreId(e.target.value)}>
                  {!storeOptions.length && <option value={admin.store_id}>{admin.store_name || admin.store_id}</option>}
                  {storeOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
                <button onClick={saveStore} disabled={storeSaving || !storeId || storeId === admin.store_id} className="px-4 py-2 rounded-xl bg-violet-600 text-sm font-bold text-white disabled:opacity-40">
                  {storeSaving ? "Moving…" : "Move"}
                </button>
              </div>
              <p className="mt-2 text-xs text-slate-500">Currently: <b>{admin.store_name || admin.store_id}</b></p>
            </section>
          )}
          {admin.scope === "hq" && (
            <section className="mb-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={departments.includes("HQ")}
                  onChange={() => toggleDepartment("HQ")}
                />
                <span>
                  <span className="block text-sm font-bold text-slate-800">Admin Management Panel access</span>
                  <span className="mt-0.5 block text-xs text-slate-500">
                    Separate from the departments below — this is what lets this admin open Admin Management itself (Stores &amp; Admins, Admin Management, Department Reports, etc.), not just the department tabs ticked below. Usually only the tenant's primary HQ admin needs this.
                  </span>
                </span>
              </label>
            </section>
          )}
          <section className="mb-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-widest text-slate-500">Departments</p>
                <p className="mt-1 text-xs text-slate-400">{admin.scope === "store" ? "Store-only departments shown here; use Move above to change which store." : "HQ scope is fixed for this admin."}</p>
              </div>
              <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700">{departments.filter((d) => d !== "HQ").length} selected</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {availableDepartments.map(department => {
                const active = departments.includes(department);
                // Already-assigned departments stay freely toggleable (off) even if
                // the tenant later re-locks that department — only NEW selections
                // of a not-yet-unlocked department are blocked here.
                const locked = admin.scope !== "store" && !active && Array.isArray(enabledDepartments) && !enabledDepartments.includes(department);
                return <button key={department} type="button" disabled={locked} onClick={() => toggleDepartment(department)}
                  title={locked ? "Not unlocked for this business yet — enable it under Admin Panel → Departments." : DEPT_HINT_BY_ID[department]}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left text-sm font-semibold transition ${
                    locked ? "border-slate-100 bg-slate-50 text-slate-300 cursor-not-allowed" :
                    active ? "border-violet-300 bg-violet-50 text-violet-800" : "border-slate-200 text-slate-600 hover:border-violet-200"}`}>
                  <span className={`flex h-4 w-4 items-center justify-center rounded border ${active && !locked ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300"}`}>
                    {active && !locked && <CheckCircle className="h-3 w-3"/>}
                  </span>
                  {deptLabel(department)}{locked && <Lock className="h-3 w-3 ml-auto shrink-0"/>}
                </button>;
              })}
            </div>
            {(availableDepartments.includes("Merchandiser Buyer") || availableDepartments.includes("Production & Job Work")) && (
              <p className="mt-2 text-[11px] text-slate-400">
                💡 Merchandiser Buyer (trade goods) and Production &amp; Job Work (manufacturing — has its own fabric buying) are independent. Pick based on what this retailer actually does, not both by default.
              </p>
            )}
          </section>
          {admin.scope === "store" && departments.includes("Customer CRM") && (
            <section className="mb-6 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <p className="text-xs font-black uppercase tracking-widest text-slate-500">Customer CRM tabs <span className="text-slate-400 font-normal normal-case tracking-normal">— leave all unticked for access to every tab</span></p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CRM_TAB_PERMISSIONS.map(tab => {
                  const active = permissions.includes(tab.id);
                  return <button key={tab.id} type="button" onClick={() => toggle(tab.id)}
                    className={`flex items-center gap-3 rounded-xl border p-3 text-left text-sm font-semibold transition ${active ? "border-indigo-300 bg-indigo-50 text-indigo-800" : "border-slate-200 text-slate-600 hover:border-indigo-200"}`}>
                    <span className={`flex h-4 w-4 items-center justify-center rounded border ${active ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300"}`}>
                      {active && <CheckCircle className="h-3 w-3"/>}
                    </span>
                    {tab.label}
                  </button>;
                })}
              </div>
              {CRM_TAB_PERMISSIONS.some(tab => permissions.includes(tab.id)) && (
                <p className="text-[11px] text-slate-400">This admin will only see the ticked tab(s) above in Customer CRM — everything else stays hidden.</p>
              )}
            </section>
          )}
          {admin.scope === "store" && (
            <section className="mb-6 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <p className="text-xs font-black uppercase tracking-widest text-slate-500">Org placement <span className="text-slate-400 font-normal normal-case tracking-normal">— optional, for org structure only</span></p>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={LBL}>Division</label>
                  <input className={INP} list="edit-division-options" value={division} onChange={e=>setDivision(e.target.value)} placeholder="e.g. Menswear" />
                  <datalist id="edit-division-options">{divisionOptions.map(v => <option key={v} value={v} />)}</datalist>
                </div>
                <div>
                  <label className={LBL}>Section</label>
                  <input className={INP} list="edit-section-options" value={section} onChange={e=>setSection(e.target.value)} placeholder="e.g. Billing" />
                  <datalist id="edit-section-options">{sectionOptions.map(v => <option key={v} value={v} />)}</datalist>
                </div>
                <div>
                  <label className={LBL}>Floor</label>
                  <input className={INP} list="edit-floor-options" value={floor} onChange={e=>setFloor(e.target.value)} placeholder="e.g. Ground Floor" />
                  <datalist id="edit-floor-options">{floorOptions.map(v => <option key={v} value={v} />)}</datalist>
                </div>
              </div>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input type="checkbox" checked={isHead} onChange={e=>setIsHead(e.target.checked)} className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-400" />
                <span className="text-sm font-semibold text-slate-700">Head of {deptLabel(departments[0] || admin.department)}</span>
              </label>
              {isHead && !admin.is_department_head && <p className="text-[11px] text-amber-600">This replaces the current head of {deptLabel(departments[0] || admin.department)}, if there is one.</p>}
            </section>
          )}
          <p className="mb-3 -mt-1 text-[11px] text-slate-400">💡 Hover any tab below for what it unlocks. Unless marked "ALL stores", a permission only applies at this admin's own store/branch.</p>
          {["Operations", "Store", "Admin", "Growth"].map(group => (
            <div key={group} className="mb-6 last:mb-0">
              <p className="text-xs font-black text-slate-500 uppercase tracking-widest mb-3">{group}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PERMISSIONS.filter(p => p.group === group).map(permission => {
                  const active = permissions.includes(permission.id);
                  return (
                    <button key={permission.id} type="button" onClick={() => toggle(permission.id)} title={permission.desc}
                      className={`flex items-center gap-3 p-3 rounded-xl border text-left transition ${active ? "bg-indigo-50 border-indigo-300 text-indigo-800" : "border-slate-200 text-slate-600 hover:border-indigo-200"}`}>
                      <span className={`w-4 h-4 rounded border flex items-center justify-center ${active ? "bg-indigo-600 border-indigo-600 text-white" : "border-slate-300"}`}>
                        {active && <CheckCircle className="w-3 h-3"/>}
                      </span>
                      <span className="text-sm font-semibold">{permission.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {(permissions.includes("discount_manager") || permissions.includes("promotions_manager")) && (
            <p className="-mt-2 mb-4 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              ⚠️ {permissions.includes("discount_manager") && permissions.includes("promotions_manager")
                ? "Discount Manager and Promotions are"
                : permissions.includes("discount_manager") ? "Discount Manager is" : "Promotions is"} tenant-wide — this admin's changes will go live at every store in the tenant, not just their own.
            </p>
          )}
        </div>
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-slate-100">
          <button onClick={onClose} disabled={saving} className="px-4 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600">Cancel</button>
          <button onClick={save} disabled={saving} className="px-5 py-2.5 bg-indigo-600 rounded-xl text-sm font-bold text-white disabled:opacity-50">
            {saving ? "Saving..." : "Save Access"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ViewAdminModal({ admin, onClose }) {
  if (!admin) return null;
  return (
    <div className="fixed inset-0 overflow-y-auto overscroll-contain bg-black/40 p-4 backdrop-blur-sm" style={{zIndex:99999}}>
      <div className="flex min-h-full items-start justify-center sm:items-center">
      <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 bg-white px-6 py-4">
          <h2 className="text-base font-bold text-slate-900">Admin Details</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"><X className="w-4 h-4"/></button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-6">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-black text-xl">
              {admin.name?.charAt(0).toUpperCase()}
            </div>
            <div>
              <p className="text-base font-bold text-slate-900">{admin.name}</p>
              <p className="text-sm text-slate-500">{admin.email}</p>
              {admin.phone && <p className="text-xs text-slate-400">{admin.phone}</p>}
            </div>
          </div>
          {[
            ["Scope",       admin.scope === "hq" ? "HQ Admin" : "Store Admin"],
            ["Store",       admin.store_name || "—"],
            ["Division",    admin.division || "—"],
            ["Section",     admin.section || "—"],
            ["Floor",       admin.floor || "—"],
            ["Department head", admin.is_department_head ? "★ Yes" : "No"],
            ["Status",      admin.status],
            ["Password",    admin.password_set ? "Set" : "Pending setup"],
            ["Tenant",      admin.tenant_id],
            ["Created",     (admin.created_at||"").slice(0,10)],
          ].map(([label,value]) => (
            <div key={label} className="flex justify-between items-center py-1.5 border-b border-slate-50 last:border-0">
              <span className="text-xs text-slate-500 font-semibold">{label}</span>
              <span className="text-xs text-slate-900 font-bold">{value}</span>
            </div>
          ))}
          <div>
            <p className="text-xs text-slate-500 font-semibold mb-2">Departments</p>
            <div className="flex flex-wrap gap-1.5">
              {(admin.managedDepartments||[]).map(d => (
                <span key={d} className="px-2.5 py-1 bg-indigo-100 text-indigo-700 rounded-full text-xs font-bold">{deptLabel(d)}</span>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs text-slate-500 font-semibold mb-2">Permissions ({(admin.permissions||[]).length})</p>
            <div className="flex flex-wrap gap-1.5">
              {(admin.permissions||[]).map(p => (
                <span key={p} className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded-lg text-[10px] font-bold">{p}</span>
              ))}
              {!(admin.permissions||[]).length && <span className="text-xs text-slate-400">No permissions set</span>}
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// BUY EXTRA ADMIN SEATS — same in-app Orders-API + verify-payment pattern
// already used by StoreOwnerDashboard.jsx's plan-upgrade checkout, just
// scoped to seats instead of a whole tier. Synchronous confirmation via the
// handler callback below, no webhook wiring needed.
// ══════════════════════════════════════════════════════════════════════════════
function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-rms-razorpay-checkout="true"]');
    if (existing) { existing.addEventListener("load", resolve, { once: true }); return; }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.rmsRazorpayCheckout = "true";
    script.onload = resolve;
    script.onerror = () => reject(new Error("Could not load secure payment checkout."));
    document.body.appendChild(script);
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// PLAN RENEWAL BANNER — was single-store-only (see StoreOwnerDashboard.jsx's
// StorePlanStatus); /api/retailer-subscriptions/me now also covers
// multi-store tenants on the self-serve paid billing path.
// ══════════════════════════════════════════════════════════════════════════════
const UPGRADE_PLAN_ORDER = { basic: 0, professional: 1, enterprise: 2 };
const UPGRADE_PLAN_INFO = {
  professional: { label: "Professional", stores: 5, admins: 15, price_inr: 90000 },
  enterprise:   { label: "Enterprise",   stores: "Unlimited", admins: "Unlimited", price_inr: 125000 },
};

function UpgradePlanModal({ currentPlan, onClose }) {
  const [upgrading, setUpgrading] = useState("");
  const targets = Object.keys(UPGRADE_PLAN_INFO).filter(
    (key) => UPGRADE_PLAN_ORDER[key] > (UPGRADE_PLAN_ORDER[currentPlan] ?? 0)
  );

  const upgrade = async (plan) => {
    setUpgrading(plan);
    try {
      const result = await api("/api/retailer-subscriptions/upgrade", {
        method: "POST",
        body: JSON.stringify({ requested_plan: plan }),
      });
      if (!result.payment_link) throw new Error("Razorpay did not return a secure payment link.");
      window.location.assign(result.payment_link);
    } catch (e) {
      toast.error(e.message || "Could not start secure upgrade.");
      setUpgrading("");
    }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-white">Upgrade Plan</h2>
            <p className="text-indigo-100 text-xs mt-0.5">More stores and staff seats, billed monthly</p>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-3">
          {targets.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-6">You're already on the top plan — nothing higher to upgrade to.</p>
          ) : targets.map((key) => {
            const plan = UPGRADE_PLAN_INFO[key];
            return (
              <div key={key} className="rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-black text-slate-900">{plan.label}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{plan.stores} store{plan.stores !== 1 ? "s" : ""} · {plan.admins} staff seats</p>
                  <p className="text-sm font-bold text-indigo-700 mt-1">₹{plan.price_inr.toLocaleString("en-IN")}/month</p>
                </div>
                <button onClick={() => upgrade(key)} disabled={Boolean(upgrading)}
                  className="shrink-0 h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold disabled:opacity-50 transition">
                  {upgrading === key ? "Opening…" : `Upgrade`}
                </button>
              </div>
            );
          })}
          <p className="text-[11px] text-slate-400 pt-1">Your current billing cycle ends and a fresh {targets[0] ? UPGRADE_PLAN_INFO[targets[0]].label : "new"}-plan cycle starts once payment is confirmed.</p>
        </div>
      </div>
    </div>,
    document.body
  );
}

function SubscriptionBanner() {
  const [subscription, setSubscription] = useState(null);
  const [loading, setLoading] = useState(true);
  const [renewing, setRenewing] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);

  useEffect(() => {
    api("/api/retailer-subscriptions/me")
      .then(setSubscription)
      .catch(() => setSubscription(null))
      .finally(() => setLoading(false));
  }, []);

  const renew = async () => {
    setRenewing(true);
    try {
      const result = await api("/api/retailer-subscriptions/renew", { method: "POST" });
      if (!result.payment_link) throw new Error("Razorpay did not return a secure payment link.");
      window.location.assign(result.payment_link);
    } catch (e) {
      toast.error(e.message || "Could not start secure renewal.");
      setRenewing(false);
    }
  };

  if (loading || !subscription?.is_paid_plan) return null;
  const dueDate = subscription.next_payment_due
    ? new Date(subscription.next_payment_due).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "Now";
  const urgent = subscription.access_state !== "active" || Number(subscription.days_remaining) <= 7;
  const statusText = subscription.access_state === "active"
    ? `${subscription.days_remaining} day${Number(subscription.days_remaining) === 1 ? "" : "s"} left`
    : subscription.access_state === "grace" ? "Grace period active" : "Renewal required";
  const canUpgrade = (UPGRADE_PLAN_ORDER[subscription.plan] ?? 0) < UPGRADE_PLAN_ORDER.enterprise;

  return (
    <section className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 shadow-sm ${urgent ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
      <div className="flex min-w-0 items-center gap-3">
        <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${urgent ? "bg-amber-500 text-white" : "bg-emerald-600 text-white"}`}><CalendarClock className="h-5 w-5" /></div>
        <div>
          <p className="text-xs font-black uppercase tracking-[.12em] text-slate-500">RMS subscription</p>
          <h2 className="text-sm font-black text-slate-950">{subscription.plan_label} Plan · {statusText}</h2>
          <p className="text-xs text-slate-600">Next payment due {dueDate} · ₹{Number(subscription.amount_inr || 0).toLocaleString("en-IN")}/month</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {canUpgrade && (
          <button type="button" onClick={() => setShowUpgrade(true)}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-indigo-300 bg-white px-4 text-sm font-black text-indigo-700 hover:bg-indigo-50 transition">
            <ArrowUpRight className="h-4 w-4" /> Upgrade Plan
          </button>
        )}
        <button type="button" onClick={renew} disabled={renewing} className={`inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-black text-white transition disabled:opacity-60 ${urgent ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"}`}>
          <CreditCard className="h-4 w-4" /> {renewing ? "Opening secure payment…" : "Renew securely"}
        </button>
      </div>
      {showUpgrade && <UpgradePlanModal currentPlan={subscription.plan} onClose={() => setShowUpgrade(false)} />}
    </section>
  );
}

const KYB_BANNER_CFG = {
  "Not started": { bg: "border-slate-200 bg-slate-50", icon: ShieldQuestion, iconBg: "bg-slate-500", label: "Business verification needed", cta: "Complete verification" },
  "Submitted":   { bg: "border-amber-200 bg-amber-50", icon: ShieldAlert,    iconBg: "bg-amber-500", label: "Business verification pending review", cta: "View submission" },
  "Rejected":    { bg: "border-rose-200 bg-rose-50",   icon: ShieldAlert,    iconBg: "bg-rose-600",  label: "Business verification was rejected", cta: "Resubmit" },
};

function BusinessVerificationModal({ status, onClose, onSubmitted }) {
  const [form, setForm] = useState({ legal_name: "", business_address: "", pan: "", gstin: "", gst_certificate_url: "", pan_document_url: "" });
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState("");

  useEffect(() => {
    api("/hq/kyb")
      .then((res) => {
        const data = res.data || {};
        setForm({
          legal_name: data.legal_name || "", business_address: data.business_address || "",
          pan: data.pan || "", gstin: data.gstin || "",
          gst_certificate_url: data.gst_certificate_url || "", pan_document_url: data.pan_document_url || "",
        });
        setNote(data.note || "");
      })
      .catch(() => toast.error("Could not load business verification"))
      .finally(() => setLoading(false));
  }, []);

  const uploadDoc = async (documentType, file) => {
    setUploading(documentType);
    try {
      const body = new FormData();
      body.append("file", file);
      const token = localStorage.getItem("admin_token") || "";
      const res = await fetch(`${API}/hq/kyb/documents/${documentType}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body });
      const result = await res.json();
      if (!res.ok) throw new Error(result.detail || "Upload failed");
      setForm((p) => ({ ...p, [documentType === "gst_certificate" ? "gst_certificate_url" : "pan_document_url"]: result.url }));
      toast.success(`${file.name} uploaded`);
    } catch (e) { toast.error(e.message || "Upload failed"); }
    finally { setUploading(""); }
  };

  const submit = async () => {
    setSaving(true);
    try {
      await api("/hq/kyb", { method: "PATCH", body: JSON.stringify(form) });
      toast.success("Business verification submitted for SuperAdmin review.");
      onSubmitted();
      onClose();
    } catch (e) { toast.error(e.message || "Could not submit."); }
    finally { setSaving(false); }
  };

  const readOnly = status === "Submitted" || status === "Verified";

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-bold text-white">Business Verification (KYB)</h2>
            <p className="text-indigo-100 text-xs mt-0.5">Prove your business is legitimate to unlock uninterrupted purchasing</p>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loading ? (
            <p className="text-sm text-slate-400 text-center py-8">Loading…</p>
          ) : (
            <>
              {!readOnly && (
                <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-xs text-slate-700 space-y-1.5">
                  <p className="font-black text-indigo-900">Why we ask</p>
                  <p>RMS confirms every retailer is a real, registered business before it can keep dealing with vendors — this protects vendors from fake or fraudulent buyers.</p>
                  <p className="font-black text-indigo-900 pt-1">What you'll need</p>
                  <ol className="list-decimal list-inside space-y-0.5">
                    <li>Your registered legal business name and address</li>
                    <li>Your business PAN (format: AAAAA9999A)</li>
                    <li>Your business GSTIN (15 characters)</li>
                    <li>A clear photo or PDF of your GST certificate</li>
                    <li>A clear photo or PDF of your PAN card</li>
                  </ol>
                  <p className="font-black text-indigo-900 pt-1">What happens next</p>
                  <p>Fill the details below, upload both documents, then submit. A SuperAdmin reviews it — you'll see the result here once it's checked.</p>
                </div>
              )}
              {status === "Rejected" && note && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">Rejected: {note}</div>
              )}
              {readOnly && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700">
                  {status === "Verified" ? "Your business is verified." : "Submitted — awaiting SuperAdmin review."}
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Legal business name *</label>
                  <input disabled={readOnly} className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400 disabled:bg-slate-50 disabled:text-slate-500" value={form.legal_name} onChange={(e) => setForm((p) => ({ ...p, legal_name: e.target.value }))} placeholder="As per GST/PAN records" />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Business address *</label>
                  <input disabled={readOnly} className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400 disabled:bg-slate-50 disabled:text-slate-500" value={form.business_address} onChange={(e) => setForm((p) => ({ ...p, business_address: e.target.value }))} placeholder="Registered address" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">PAN *</label>
                  <input disabled={readOnly} className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm font-mono uppercase outline-none focus:ring-2 focus:ring-indigo-400 disabled:bg-slate-50 disabled:text-slate-500" value={form.pan} onChange={(e) => setForm((p) => ({ ...p, pan: e.target.value.toUpperCase() }))} maxLength={10} placeholder="AAAAA9999A" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">GSTIN *</label>
                  <input disabled={readOnly} className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm font-mono uppercase outline-none focus:ring-2 focus:ring-indigo-400 disabled:bg-slate-50 disabled:text-slate-500" value={form.gstin} onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))} maxLength={15} placeholder="27AAAZUD..." />
                </div>
              </div>
              {[
                { label: "GST certificate", type: "gst_certificate", url: form.gst_certificate_url },
                { label: "PAN document", type: "pan_document", url: form.pan_document_url },
              ].map(({ label, type, url }) => (
                <div key={type} className="rounded-2xl border border-dashed border-indigo-200 bg-indigo-50/40 p-3.5">
                  <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-slate-500">{label} *</p>
                  <p className="mt-1 text-[11px] leading-4 text-slate-500">Upload JPG, PNG, WEBP or PDF up to 10 MB.</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {!readOnly && (
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-extrabold text-indigo-700 transition hover:bg-indigo-50">
                        <Upload className="h-3.5 w-3.5" />{uploading === type ? "Uploading…" : url ? "Replace file" : "Upload file"}
                        <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" disabled={Boolean(uploading)} onChange={(e) => { const file = e.target.files?.[0]; if (file) uploadDoc(type, file); e.target.value = ""; }} />
                      </label>
                    )}
                    {url && <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100"><ExternalLink className="h-3.5 w-3.5" /> Preview</a>}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
        {!readOnly && !loading && (
          <div className="px-6 py-4 border-t border-slate-100 flex gap-3 shrink-0">
            <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Cancel</button>
            <button onClick={submit} disabled={saving} className="flex-1 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50">
              {saving ? "Submitting…" : "Submit for review"}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

function BusinessVerificationBanner() {
  const [kyb, setKyb] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);

  const load = useCallback(() => {
    api("/hq/kyb").then((res) => setKyb(res.data)).catch(() => setKyb(null)).finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loading || !kyb || kyb.status === "Verified") return null;
  const cfg = KYB_BANNER_CFG[kyb.status] || KYB_BANNER_CFG["Not started"];
  const Icon = cfg.icon;
  const daysLeft = kyb.required_after ? Math.ceil((new Date(kyb.required_after) - new Date()) / 86400000) : null;
  const deadlineText = kyb.status === "Submitted"
    ? "Our team is reviewing your submission — no action needed right now."
    : daysLeft === null ? null
    : daysLeft > 0 ? `You have ${daysLeft} day${daysLeft !== 1 ? "s" : ""} left before new purchase orders and vendor payments are paused.`
    : "New purchase orders and vendor payments are paused until this is completed.";

  return (
    <section className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 shadow-sm ${cfg.bg}`}>
      <div className="flex min-w-0 items-center gap-3">
        <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${cfg.iconBg} text-white`}><Icon className="h-5 w-5" /></div>
        <div>
          <p className="text-xs font-black uppercase tracking-[.12em] text-slate-500">RMS business verification</p>
          <h2 className="text-sm font-black text-slate-950">{cfg.label}</h2>
          <p className="text-xs text-slate-600">
            {kyb.status === "Rejected"
              ? "Your last submission was rejected — open it to see why and resubmit."
              : "We need proof this is a real registered business: your legal name, address, PAN, GSTIN, and a copy of your GST certificate and PAN card."}
            {deadlineText && <span className="font-bold"> {deadlineText}</span>}
          </p>
        </div>
      </div>
      <button type="button" onClick={() => setShowModal(true)}
        className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 px-4 text-sm font-black text-white transition">
        <ShieldCheck className="h-4 w-4" /> {cfg.cta}
      </button>
      {showModal && <BusinessVerificationModal status={kyb.status} onClose={() => setShowModal(false)} onSubmitted={load} />}
    </section>
  );
}

function InvoiceEmailSettingsModal({ onClose }) {
  const EMPTY = { enabled: false, host: "", port: 587, user: "", mail_from: "", use_ssl: false, password: "" };
  const [form, setForm] = useState(EMPTY);
  const [hasPassword, setHasPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testing, setTesting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    api("/hq/settings/invoice-email")
      .then((res) => {
        const data = res.data || {};
        setForm({
          enabled: Boolean(data.enabled), host: data.host || "", port: data.port || 587,
          user: data.user || "", mail_from: data.mail_from || "", use_ssl: Boolean(data.use_ssl), password: "",
        });
        setHasPassword(Boolean(data.has_password));
      })
      .catch(() => toast.error("Could not load invoice email settings"))
      .finally(() => setLoading(false));
  }, []);

  const set = (patch) => setForm((p) => ({ ...p, ...patch }));

  const save = async () => {
    setSaving(true);
    try {
      await api("/hq/settings/invoice-email", { method: "PUT", body: JSON.stringify(form) });
      toast.success("Invoice email settings saved.");
      if (form.password) setHasPassword(true);
      set({ password: "" });
    } catch (e) { toast.error(e.message || "Could not save settings."); }
    finally { setSaving(false); }
  };

  const runTest = async () => {
    if (!testEmail.trim()) { toast.error("Enter an email address to send the test to."); return; }
    setTesting(true);
    try {
      await api("/hq/settings/invoice-email/test", { method: "POST", body: JSON.stringify({ ...form, to_email: testEmail.trim() }) });
      toast.success(`Test email sent to ${testEmail.trim()}.`);
    } catch (e) { toast.error(e.message || "Test email failed."); }
    finally { setTesting(false); }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-bold text-white">Invoice Email Settings</h2>
            <p className="text-indigo-100 text-xs mt-0.5">Send customer invoice emails from your own mailbox instead of the shared RMS address</p>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loading ? (
            <p className="text-sm text-slate-400 text-center py-8">Loading…</p>
          ) : (
            <>
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-xs text-slate-700 space-y-1.5">
                <p>Enter your business mailbox's SMTP details below. Get these from whoever manages your domain's email (host, port, username, password). Send a test email before turning this on — a customer's invoice only uses these settings once "Use my own SMTP" is enabled.</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">SMTP host *</label>
                  <input className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400" value={form.host} onChange={(e) => set({ host: e.target.value })} placeholder="mail.yourdomain.com" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Port</label>
                  <input type="number" className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400" value={form.port} onChange={(e) => set({ port: Number(e.target.value) || "" })} placeholder="587" />
                </div>
                <div className="flex items-end pb-2.5">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600">
                    <input type="checkbox" checked={form.use_ssl} onChange={(e) => set({ use_ssl: e.target.checked, port: e.target.checked ? 465 : 587 })} />
                    Use SSL (port 465) instead of STARTTLS (587)
                  </label>
                </div>
                <div className="col-span-2 -mt-1 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-5 text-slate-600">
                  <p className="font-extrabold uppercase tracking-[0.1em] text-slate-500 mb-1">How to set host, port & SSL</p>
                  <ol className="list-decimal list-inside space-y-0.5">
                    <li>Ask whoever manages your domain's email (cPanel/webmail, Zoho, Microsoft 365, Google Workspace) for the SMTP host, port and whether it needs SSL or STARTTLS.</li>
                    <li>Port <strong>587</strong> → leave "Use SSL" <strong>unchecked</strong> (STARTTLS). Most business webmail, Zoho, Microsoft 365 and Google Workspace use this.</li>
                    <li>Port <strong>465</strong> → <strong>check</strong> "Use SSL". Common on cPanel-style hosting webmail.</li>
                    <li>Any other port (e.g. 25, 2525) → type it into the Port field yourself, then check or uncheck "Use SSL" to match what your provider's docs say for that port.</li>
                    <li>Always click <strong>Send test</strong> below after entering these — a wrong port/SSL pairing fails the test immediately instead of failing silently on a real customer's invoice later.</li>
                  </ol>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Username / mailbox address *</label>
                  <input className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400" value={form.user} onChange={(e) => set({ user: e.target.value })} placeholder="billing@yourdomain.com" />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">From address (optional — defaults to username)</label>
                  <input className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400" value={form.mail_from} onChange={(e) => set({ mail_from: e.target.value })} placeholder="billing@yourdomain.com" />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">
                    Password {hasPassword ? "(leave blank to keep the saved one)" : "*"}
                  </label>
                  <div className="relative">
                    <input type={showPassword ? "text" : "password"} className="w-full px-3 py-2.5 pr-10 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400" value={form.password} onChange={(e) => set({ password: e.target.value })} placeholder={hasPassword ? "••••••••" : "Mailbox password"} />
                    <button type="button" onClick={() => setShowPassword((p) => !p)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-slate-500">Send a test email first</p>
                <div className="flex gap-2">
                  <input className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="you@example.com" />
                  <button onClick={runTest} disabled={testing} className="shrink-0 px-3 py-2 border border-indigo-200 bg-indigo-50 text-indigo-700 rounded-xl text-xs font-bold hover:bg-indigo-100 transition disabled:opacity-50">
                    {testing ? "Sending…" : "Send test"}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
                Use my own SMTP for customer invoice emails
              </label>
              {form.enabled && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  Once saved, every customer invoice email will be sent from the address above. Make sure the test above succeeded first.
                </p>
              )}
            </>
          )}
        </div>
        {!loading && (
          <div className="px-6 py-4 border-t border-slate-100 flex gap-3 shrink-0">
            <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Close</button>
            <button onClick={save} disabled={saving} className="flex-1 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50">
              {saving ? "Saving…" : "Save settings"}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// WhatsApp (AiSensy) is deliberately scoped to the "billing" purpose only
// right now — one sibling document per purpose would live alongside it on
// tenants_collection.whatsapp_integrations if marketing/CRM broadcasts are
// ever added, same precedent as InvoiceEmailSettingsModal just above.
function WhatsAppBillingSettingsModal({ onClose }) {
  const EMPTY = { enabled: false, provider: "aisensy", campaign_name: "", country_code: "", api_key: "" };
  const [form, setForm] = useState(EMPTY);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testMobile, setTestMobile] = useState("");
  const [testing, setTesting] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);

  useEffect(() => {
    api("/hq/settings/whatsapp/billing")
      .then((res) => {
        const data = res.data || {};
        setForm({
          enabled: Boolean(data.enabled), provider: data.provider || "aisensy",
          campaign_name: data.campaign_name || "", country_code: data.country_code || "", api_key: "",
        });
        setHasApiKey(Boolean(data.has_api_key));
      })
      .catch(() => toast.error("Could not load WhatsApp billing settings"))
      .finally(() => setLoading(false));
  }, []);

  const set = (patch) => setForm((p) => ({ ...p, ...patch }));

  const save = async () => {
    setSaving(true);
    try {
      await api("/hq/settings/whatsapp/billing", { method: "PUT", body: JSON.stringify(form) });
      toast.success("WhatsApp billing settings saved.");
      if (form.api_key) setHasApiKey(true);
      set({ api_key: "" });
    } catch (e) { toast.error(e.message || "Could not save settings."); }
    finally { setSaving(false); }
  };

  const runTest = async () => {
    if (!testMobile.trim()) { toast.error("Enter a mobile number to send the test to."); return; }
    setTesting(true);
    try {
      await api("/hq/settings/whatsapp/billing/test", { method: "POST", body: JSON.stringify({ ...form, to_mobile: testMobile.trim() }) });
      toast.success(`Test WhatsApp message sent to ${testMobile.trim()}.`);
    } catch (e) { toast.error(e.message || "Test message failed."); }
    finally { setTesting(false); }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden">
        <div className="bg-gradient-to-r from-emerald-600 to-emerald-700 px-6 py-5 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-bold text-white">WhatsApp Billing (AiSensy)</h2>
            <p className="text-emerald-100 text-xs mt-0.5">Send the post-bill WhatsApp link through your own AiSensy account instead of the shared RMS one</p>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loading ? (
            <p className="text-sm text-slate-400 text-center py-8">Loading…</p>
          ) : (
            <>
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-4 text-xs text-slate-700 space-y-1.5">
                <p>This is for <strong>billing messages only</strong> — the link a customer gets right after a Cashier POS bill is saved. WhatsApp broadcasts for marketing/CRM are a separate, future setting and aren't affected by this.</p>
                <p>Get the API key and campaign name from your AiSensy dashboard. The campaign must be an already-approved template with exactly two variables, in this order: store name, then bill link.</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Provider</label>
                  <input className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-slate-50 text-slate-500" value="AiSensy" disabled />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Campaign name *</label>
                  <input className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-400" value={form.campaign_name} onChange={(e) => set({ campaign_name: e.target.value })} placeholder="exact approved template name" />
                </div>
                <div className="col-span-2 -mt-1 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-5 text-slate-600">
                  <p className="font-extrabold uppercase tracking-[0.1em] text-slate-500 mb-1">How to get these from AiSensy</p>
                  <ol className="list-decimal list-inside space-y-0.5">
                    <li>Log in to your AiSensy dashboard (<a href="https://app.aisensy.com" target="_blank" rel="noreferrer" className="text-emerald-700 underline">app.aisensy.com</a>) with your business's own AiSensy account — not RMS's.</li>
                    <li>Under <strong>Manage → API Keys</strong>, copy your account's API key and paste it below.</li>
                    <li>Under <strong>Campaigns</strong>, create (or pick an existing) WhatsApp template with <strong>exactly two variables</strong>, in this order — store name, then bill link — e.g. <em>"Hi! Your bill from {'{{1}}'} is ready. View it here: {'{{2}}'}"</em>.</li>
                    <li>Submit that template for WhatsApp's approval if it isn't approved yet — AiSensy will reject sends against an unapproved template, and so will the test button below.</li>
                    <li>Once approved, copy the campaign's exact name (case-sensitive) into "Campaign name" above.</li>
                    <li>Only change "Country code" if your customers' mobile numbers aren't Indian 10-digit numbers — leave it blank otherwise.</li>
                    <li>Always click <strong>Send test</strong> below before turning this on — a wrong key or an unapproved template fails the test immediately instead of failing silently on a real customer's bill later.</li>
                  </ol>
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Country code (optional — defaults to 91)</label>
                  <input className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-400" value={form.country_code} onChange={(e) => set({ country_code: e.target.value })} placeholder="91" />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">
                    API key {hasApiKey ? "(leave blank to keep the saved one)" : "*"}
                  </label>
                  <div className="relative">
                    <input type={showApiKey ? "text" : "password"} className="w-full px-3 py-2.5 pr-10 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-400" value={form.api_key} onChange={(e) => set({ api_key: e.target.value })} placeholder={hasApiKey ? "••••••••" : "AiSensy API key"} />
                    <button type="button" onClick={() => setShowApiKey((p) => !p)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                      {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-slate-500">Send a test WhatsApp message first</p>
                <div className="flex gap-2">
                  <input className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-400" value={testMobile} onChange={(e) => setTestMobile(e.target.value)} placeholder="10-digit mobile number" />
                  <button onClick={runTest} disabled={testing} className="shrink-0 px-3 py-2 border border-emerald-200 bg-emerald-50 text-emerald-700 rounded-xl text-xs font-bold hover:bg-emerald-100 transition disabled:opacity-50">
                    {testing ? "Sending…" : "Send test"}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm font-bold text-slate-700">
                <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
                Use my own AiSensy account for bill WhatsApp messages
              </label>
              {form.enabled && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  Once saved, every post-bill WhatsApp message will be sent through the campaign above. Make sure the test above succeeded first.
                </p>
              )}
            </>
          )}
        </div>
        {!loading && (
          <div className="px-6 py-4 border-t border-slate-100 flex gap-3 shrink-0">
            <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Close</button>
            <button onClick={save} disabled={saving} className="flex-1 py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50">
              {saving ? "Saving…" : "Save settings"}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

function BuySeatsModal({ onClose, onPurchased }) {
  const [status, setStatus] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/retailer-seats/me")
      .then(setStatus)
      .catch((e) => setError(e.message || "Could not load seat info."))
      .finally(() => setLoading(false));
  }, []);

  const pay = async () => {
    setPaying(true); setError("");
    try {
      const checkout = await api("/api/retailer-seats/checkout", {
        method: "POST",
        body: JSON.stringify({ quantity }),
      });
      await loadRazorpayCheckout();
      if (!window.Razorpay) throw new Error("Secure payment checkout is unavailable. Please try again.");
      const razorpay = new window.Razorpay({
        key: checkout.key_id,
        amount: checkout.amount,
        currency: checkout.currency,
        name: "RMS Admin Seats",
        description: `${checkout.quantity} extra admin seat${checkout.quantity !== 1 ? "s" : ""}`,
        order_id: checkout.order_id,
        theme: { color: "#4f46e5" },
        handler: async (response) => {
          try {
            const result = await api("/api/retailer-seats/verify-payment", {
              method: "POST",
              body: JSON.stringify(response),
            });
            if (result.bonus_seats_added > 0) {
              toast.success(result.message);
              onPurchased();
              onClose();
            } else {
              toast(result.message);
              setPaying(false);
            }
          } catch (e) {
            toast.error(e.message || "Could not verify payment.");
            setPaying(false);
          }
        },
        modal: { ondismiss: () => setPaying(false) },
      });
      razorpay.open();
    } catch (e) {
      setError(e.message || "Could not start checkout.");
      setPaying(false);
    }
  };

  const total = status ? status.price_per_seat_inr * quantity : 0;

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-white">Buy Extra Admin Seats</h2>
            <p className="text-indigo-100 text-xs mt-0.5">Add seats without upgrading your whole plan</p>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          {error && <div className="bg-red-50 border border-red-200 text-red-600 text-sm rounded-md px-3 py-2">{error}</div>}
          {loading ? (
            <p className="text-sm text-slate-400 text-center py-6">Loading…</p>
          ) : status ? (
            <>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm">
                <p className="text-slate-600">
                  {status.plan_label} plan · {status.used} / {status.unlimited ? "Unlimited" : status.effective_limit} seats used
                </p>
                {status.bonus_seats > 0 && (
                  <p className="text-xs text-indigo-600 mt-1 font-semibold">
                    {status.bonus_seats} add-on seat{status.bonus_seats !== 1 ? "s" : ""} already purchased
                  </p>
                )}
              </div>
              {status.unlimited ? (
                <p className="text-sm text-slate-500 text-center py-4">Your plan already has unlimited admin seats — no add-on needed.</p>
              ) : (
                <>
                  <label className="block">
                    <span className="text-sm font-bold text-slate-700">How many extra seats?</span>
                    <input
                      type="number" min="1" max={status.max_seats_per_purchase} value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, Math.min(status.max_seats_per_purchase, Number(e.target.value) || 1)))}
                      className="mt-1.5 w-full h-11 rounded-xl border border-slate-200 px-3 text-sm focus:ring-2 focus:ring-indigo-400 outline-none"
                    />
                  </label>
                  <div className="flex items-center justify-between rounded-xl bg-indigo-50 border border-indigo-100 px-4 py-3">
                    <span className="text-sm font-semibold text-indigo-800">
                      ₹{status.price_per_seat_inr.toLocaleString("en-IN")} × {quantity} seat{quantity !== 1 ? "s" : ""}
                    </span>
                    <span className="text-lg font-black text-indigo-900">₹{total.toLocaleString("en-IN")}</span>
                  </div>
                  <button
                    onClick={pay} disabled={paying}
                    className="w-full h-11 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 text-white text-sm font-bold hover:opacity-90 disabled:opacity-50 transition"
                  >
                    {paying ? "Opening secure payment…" : `Pay ₹${total.toLocaleString("en-IN")} & Add Seats`}
                  </button>
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}

function BuyPosModal({ onClose, onPurchased }) {
  const [status, setStatus] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/retailer-pos-addons/me")
      .then(setStatus)
      .catch((e) => setError(e.message || "Could not load POS terminal info."))
      .finally(() => setLoading(false));
  }, []);

  const pay = async () => {
    setPaying(true); setError("");
    try {
      const checkout = await api("/api/retailer-pos-addons/checkout", {
        method: "POST",
        body: JSON.stringify({ quantity }),
      });
      await loadRazorpayCheckout();
      if (!window.Razorpay) throw new Error("Secure payment checkout is unavailable. Please try again.");
      const razorpay = new window.Razorpay({
        key: checkout.key_id,
        amount: checkout.amount,
        currency: checkout.currency,
        name: "RMS POS Terminals",
        description: `${checkout.quantity} extra POS terminal${checkout.quantity !== 1 ? "s" : ""}`,
        order_id: checkout.order_id,
        theme: { color: "#4f46e5" },
        handler: async (response) => {
          try {
            const result = await api("/api/retailer-pos-addons/verify-payment", {
              method: "POST",
              body: JSON.stringify(response),
            });
            if (result.bonus_pos_added > 0) {
              toast.success(result.message);
              onPurchased();
              onClose();
            } else {
              toast(result.message);
              setPaying(false);
            }
          } catch (e) {
            toast.error(e.message || "Could not verify payment.");
            setPaying(false);
          }
        },
        modal: { ondismiss: () => setPaying(false) },
      });
      razorpay.open();
    } catch (e) {
      setError(e.message || "Could not start checkout.");
      setPaying(false);
    }
  };

  const total = status ? status.price_per_pos_inr * quantity : 0;

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-white">Buy Extra POS Terminals</h2>
            <p className="text-indigo-100 text-xs mt-0.5">One-time cost per terminal — never expires</p>
          </div>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          {error && <div className="bg-red-50 border border-red-200 text-red-600 text-sm rounded-md px-3 py-2">{error}</div>}
          {loading ? (
            <p className="text-sm text-slate-400 text-center py-6">Loading…</p>
          ) : status ? (
            <>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm">
                <p className="text-slate-600">
                  {status.plan_label} plan · {status.used} / {status.unlimited ? "Unlimited" : status.effective_limit} POS terminals used
                </p>
                {status.bonus_pos > 0 && (
                  <p className="text-xs text-indigo-600 mt-1 font-semibold">
                    {status.bonus_pos} add-on terminal{status.bonus_pos !== 1 ? "s" : ""} already purchased
                  </p>
                )}
              </div>
              {status.unlimited ? (
                <p className="text-sm text-slate-500 text-center py-4">Your plan already has unlimited POS terminals — no add-on needed.</p>
              ) : (
                <>
                  <label className="block">
                    <span className="text-sm font-bold text-slate-700">How many extra POS terminals?</span>
                    <input
                      type="number" min="1" max={status.max_pos_per_purchase} value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, Math.min(status.max_pos_per_purchase, Number(e.target.value) || 1)))}
                      className="mt-1.5 w-full h-11 rounded-xl border border-slate-200 px-3 text-sm focus:ring-2 focus:ring-indigo-400 outline-none"
                    />
                  </label>
                  <div className="flex items-center justify-between rounded-xl bg-indigo-50 border border-indigo-100 px-4 py-3">
                    <span className="text-sm font-semibold text-indigo-800">
                      ₹{status.price_per_pos_inr.toLocaleString("en-IN")} × {quantity} terminal{quantity !== 1 ? "s" : ""}
                    </span>
                    <span className="text-lg font-black text-indigo-900">₹{total.toLocaleString("en-IN")}</span>
                  </div>
                  <button
                    onClick={pay} disabled={paying}
                    className="w-full h-11 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 text-white text-sm font-bold hover:opacity-90 disabled:opacity-50 transition"
                  >
                    {paying ? "Opening secure payment…" : `Pay ₹${total.toLocaleString("en-IN")} & Add Terminals`}
                  </button>
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}

const TASK_PRIORITY_CFG = {
  low: "bg-slate-100 text-slate-600", medium: "bg-blue-50 text-blue-700",
  high: "bg-amber-50 text-amber-700", urgent: "bg-rose-50 text-rose-700",
};
const TASK_STATUS_CFG = {
  open: "bg-slate-50 border-slate-200 text-slate-700",
  in_progress: "bg-blue-50 border-blue-200 text-blue-700",
  done: "bg-emerald-50 border-emerald-200 text-emerald-700",
};

function PosTerminalAccessModal({ stores, onClose }) {
  const [storeId, setStoreId] = useState("");
  const [terminals, setTerminals] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const options = stores.flatMap(s => [{ id: s.id, label: s.name }, ...(s.branches || []).map(b => ({ id: b.id, label: `${s.name} / ${b.name}` }))]);
  useEffect(() => {
    if (!storeId) { setTerminals([]); return; }
    let active = true;
    setLoading(true); setError(""); setTerminals([]);
    api(`/hq/stores/${encodeURIComponent(storeId)}/pos-terminals`)
      .then(result => { if (active) setTerminals(result.data || []); })
      .catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [storeId]);
  const changeRole = async (terminal, role) => {
    setSaving(terminal.terminal_id); setError("");
    try {
      await api(`/hq/stores/${encodeURIComponent(storeId)}/pos-terminals/${encodeURIComponent(terminal.terminal_id)}/role`, { method: "POST", body: JSON.stringify({ role }) });
      setTerminals(items => items.map(item => item.terminal_id === terminal.terminal_id ? { ...item, role } : item));
    } catch (e) { setError(e.message); }
    finally { setSaving(""); }
  };
  const removeTerminal = async (terminal) => {
    if (!window.confirm(`Remove "${terminal.terminal_name}"? This only removes it from the terminal list and frees up a POS seat -- it doesn't affect any past bills. If this device opens the POS again, it will just re-register as a new terminal.`)) return;
    setSaving(terminal.terminal_id); setError("");
    try {
      await api(`/hq/stores/${encodeURIComponent(storeId)}/pos-terminals/${encodeURIComponent(terminal.terminal_id)}`, { method: "DELETE" });
      setTerminals(items => items.filter(item => item.terminal_id !== terminal.terminal_id));
    } catch (e) { setError(e.message); }
    finally { setSaving(""); }
  };
  return createPortal(<div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/60 p-4">
    <div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl">
      <div className="flex items-center justify-between"><h2 className="text-lg font-black text-slate-900">POS Terminal Access</h2><button onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button></div>
      <div className="mt-3 rounded-xl border border-indigo-100 bg-indigo-50 p-4 text-sm text-indigo-950">
        <p className="font-bold">How to grant access</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Open the Cashier POS on the device once and name it, for example, Counter 1.</li>
          <li>Select its store or branch below and find the terminal by name.</li>
          <li>Change its access from Cashier to Supervisor, then reload the POS on that device.</li>
        </ol>
        <p className="mt-2 text-xs">Supervisor enables Dashboard, Finance and Reports for everyone using that terminal. To remove access, change it back to Cashier.</p>
      </div>
      <label className="mt-4 block text-sm font-bold text-slate-700">Store or branch
        <select value={storeId} disabled={Boolean(saving)} onChange={e => setStoreId(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-3">
          <option value="">Select a store</option>{options.map(store => <option key={store.id} value={store.id}>{store.label}</option>)}
        </select>
      </label>
      {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      <div className="mt-4 max-h-80 space-y-2 overflow-y-auto">
        {loading && <p className="text-sm text-slate-500">Loading terminals…</p>}
        {!loading && storeId && !terminals.length && !error && <p className="text-sm text-slate-500">No terminals found. Open the POS on the device first.</p>}
        {terminals.map(t => <div key={t.terminal_id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
          <span className="font-bold text-slate-800">{t.terminal_name}</span>
          <div className="flex shrink-0 items-center gap-2">
            <select aria-label={`Access for ${t.terminal_name}`} value={t.role} disabled={Boolean(saving)} onChange={e => changeRole(t, e.target.value)} className="rounded-lg border border-slate-300 p-2 text-sm">
              <option value="cashier">Cashier</option><option value="supervisor">Supervisor</option>
            </select>
            <button type="button" title="Remove this terminal" aria-label={`Remove ${t.terminal_name}`} disabled={Boolean(saving)}
              onClick={() => removeTerminal(t)}
              className="rounded-lg border border-slate-200 p-2 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>)}
      </div>
      <p className="mt-4 text-xs text-slate-500">After changing access, reload the POS on that device.</p>
    </div>
  </div>, document.body);
}

function AssignTaskModal({ admins, onClose, onAssigned }) {
  const [form, setForm] = useState({ title: "", details: "", assigned_to: "", priority: "medium", due_date: "" });
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!form.title.trim()) { toast.error("Title is required"); return; }
    if (!form.assigned_to) { toast.error("Pick who this task is for"); return; }
    setSaving(true);
    try {
      await api("/staff-tasks", { method: "POST", body: JSON.stringify(form) });
      toast.success("Task assigned.");
      onAssigned();
      onClose();
    } catch (e) { toast.error(e.message || "Could not assign task."); }
    finally { setSaving(false); }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 px-6 py-5 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Assign Task</h2>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Assign to *</label>
            <select className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400"
              value={form.assigned_to} onChange={(e) => setForm((p) => ({ ...p, assigned_to: e.target.value }))}>
              <option value="">Select staff…</option>
              {admins.map((a) => (
                <option key={a.id} value={a.id}>{a.name} — {a.managedDepartments?.[0] || a.department}{a.store_name ? ` · ${a.store_name}` : ""}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Title *</label>
            <input className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400"
              value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="e.g. Clear pending GRN backlog" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Details</label>
            <textarea className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400"
              rows={3} value={form.details} onChange={(e) => setForm((p) => ({ ...p, details: e.target.value }))} placeholder="Optional context" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Priority</label>
              <select className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400"
                value={form.priority} onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Due date</label>
              <input type="date" className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-400"
                value={form.due_date} onChange={(e) => setForm((p) => ({ ...p, due_date: e.target.value }))} />
            </div>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-slate-100 flex gap-3">
          <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Cancel</button>
          <button onClick={submit} disabled={saving} className="flex-1 py-2.5 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50">
            {saving ? "Assigning…" : "Assign"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function StaffTasksPanel({ admins }) {
  const [view, setView] = useState("mine"); // "mine" | "managed"
  const [tasks, setTasks] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showAssign, setShowAssign] = useState(false);
  const [filter, setFilter] = useState("all");

  // One-time permission probe, independent of which tab is showing.
  useEffect(() => {
    api("/staff-tasks").then(() => setCanManage(true)).catch(() => setCanManage(false));
  }, []);

  const load = useCallback((activeView) => {
    setLoading(true);
    api(activeView === "mine" ? "/staff-tasks/mine" : "/staff-tasks")
      .then((res) => setTasks(res.data || []))
      .catch(() => setTasks([]))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(view); }, [load, view]);

  const updateStatus = async (task, status) => {
    try {
      await api(`/staff-tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      load(view);
    } catch (e) { toast.error(e.message || "Could not update task."); }
  };

  const remove = async (task) => {
    try {
      await api(`/staff-tasks/${task.id}`, { method: "DELETE" });
      toast.success("Task deleted");
      load(view);
    } catch (e) { toast.error(e.message || "Could not delete task."); }
  };

  const filtered = filter === "all" ? tasks : tasks.filter((t) => t.status === filter);

  return (
    <section className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden">
      <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2"><ListChecks className="w-4.5 h-4.5 text-indigo-500" /> Staff Tasks</h2>
          <p className="text-xs text-slate-500 mt-0.5">{view === "mine" ? "Tasks assigned to you" : "Tasks you've assigned"}</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-slate-600">
            <option value="all">All</option>
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="done">Done</option>
          </select>
          {canManage && (
            <button onClick={() => setShowAssign(true)} className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold transition">
              <Plus className="w-4 h-4" /> Assign Task
            </button>
          )}
        </div>
      </div>
      <div className="px-5 pt-4">
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
          <button onClick={() => setView("mine")}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition ${view === "mine" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
            My Tasks
          </button>
          {canManage && (
            <button onClick={() => setView("managed")}
              className={`px-4 py-1.5 rounded-lg text-xs font-bold transition ${view === "managed" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
              Assigned by me
            </button>
          )}
        </div>
      </div>
      <div className="divide-y divide-slate-50 mt-2">
        {loading ? (
          <p className="p-6 text-center text-sm text-slate-400">Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-400">
            {view === "mine" ? "No tasks assigned to you " : "No tasks "}{filter !== "all" ? `with status "${filter}"` : "yet"}.
          </p>
        ) : filtered.map((t) => (
          <div key={t.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-[220px] flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-bold text-slate-900 text-sm">{t.title}</p>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${TASK_PRIORITY_CFG[t.priority] || "bg-slate-100 text-slate-600"}`}>{t.priority}</span>
              </div>
              {t.details && <p className="text-xs text-slate-500 mt-1">{t.details}</p>}
              <p className="text-xs text-slate-400 mt-1">
                {view === "mine" ? <>From <b className="text-slate-600">{t.assigned_by_name}</b></> : <>Assigned to <b className="text-slate-600">{t.assigned_to_name}</b></>}
                {t.due_date && <> · Due {t.due_date}</>}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select value={t.status} onChange={(e) => updateStatus(t, e.target.value)}
                className={`h-8 px-2 rounded-lg border text-xs font-bold ${TASK_STATUS_CFG[t.status] || ""}`}>
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="done">Done</option>
              </select>
              {view === "managed" && (
                <button onClick={() => remove(t)} className="p-1.5 hover:bg-red-50 rounded-lg text-red-400 transition" title="Delete">
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {showAssign && <AssignTaskModal admins={admins} onClose={() => setShowAssign(false)} onAssigned={() => { setView("managed"); load("managed"); }} />}
    </section>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// MAIN EXPORT
// ══════════════════════════════════════════════════════════════════════════════
export default function HQAdminManagement() {
  const [admins,    setAdmins]    = useState([]);
  const [stores,    setStores]    = useState([]);
  const [deptConfig, setDeptConfig] = useState(null);
  const [enabledDepartments, setEnabledDepartments] = useState(null);
  const [loading,   setLoading]   = useState(false);
  const [search,    setSearch]    = useState("");
  const [filterScope, setFilterScope] = useState("all");
  const [showAdd,   setShowAdd]   = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [showBuySeats, setShowBuySeats] = useState(false);
  const [showBuyPos, setShowBuyPos] = useState(false);
  const [showStaffLogins, setShowStaffLogins] = useState(false);
  const [showPosAccess, setShowPosAccess] = useState(false);
  const [showInvoiceEmail, setShowInvoiceEmail] = useState(false);
  const [showWhatsappBilling, setShowWhatsappBilling] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const toolsMenuRef = useRef(null);

  useEffect(() => {
    if (!showToolsMenu) return;
    const onEsc = (e) => { if (e.key === "Escape") setShowToolsMenu(false); };
    document.addEventListener("keydown", onEsc);
    return () => document.removeEventListener("keydown", onEsc);
  }, [showToolsMenu]);
  const [viewAdmin, setViewAdmin] = useState(null);
  const [editAdmin, setEditAdmin] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const fetchAll = useCallback(async () => {
    try {
      setLoading(true);
      const [admData, stData, deptData, tenantDeptData] = await Promise.all([
        api("/hq/admins"),
        api("/hq/stores"),
        api("/hq/departments"),
        api("/hq/tenant-departments").catch(() => null),
      ]);
      setAdmins(admData.data || []);
      setStores(stData.data  || []);
      setDeptConfig(deptData.data || null);
      setEnabledDepartments(tenantDeptData?.data?.enabled_departments ?? null);
    } catch { toast.error("Failed to load data"); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const handleSuspend = async (admin) => {
    const newStatus = (admin.status==="ACTIVE"||admin.status==="Active") ? "SUSPENDED" : "ACTIVE";
    if (newStatus === "SUSPENDED" && admin.is_department_head) {
      const proceed = window.confirm(`${admin.name} is the head of ${deptLabel(admin.managedDepartments?.[0] || admin.department)}. Suspending them leaves that department without a head — continue?`);
      if (!proceed) return;
    }
    try {
      await api(`/hq/admins/${admin.id}`, { method:"PATCH", body: JSON.stringify({ status: newStatus }) });
      toast.success(`${admin.name} ${newStatus === "ACTIVE" ? "activated" : "suspended"} — takes effect on their next request`);
      fetchAll();
    } catch (e) { toast.error(e.message); }
  };

  const handleDelete    = (admin) => setConfirmDelete(admin);
  const confirmDoDelete = async () => {
    const admin = confirmDelete;
    setConfirmDelete(null);
    try {
      await api(`/hq/admins/${admin.id}`, { method:"DELETE" });
      toast.success(`${admin.name} deleted!`);
      fetchAll();
    } catch (e) {
      toast.error(e.message || "Delete failed");
    }
  };

  const filtered = admins.filter(a => {
    const q = search.toLowerCase();
    const matchSearch = !q || [a.name, a.email, ...(a.managedDepartments||[])].some(f => (f||"").toLowerCase().includes(q));
    const matchScope  = filterScope === "all" || a.scope === filterScope;
    return matchSearch && matchScope;
  });

  const hqCount    = admins.filter(a => a.scope === "hq").length;
  const storeCount = admins.filter(a => a.scope === "store").length;

  return (
    <div className="min-h-full p-4 sm:p-6 space-y-5">

      <SubscriptionBanner />
      <BusinessVerificationBanner />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-white"/>
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900">Admin Management</h1>
            <p className="text-xs text-slate-500 mt-0.5">{admins.length} admin{admins.length!==1?"s":""} · {hqCount} HQ · {storeCount} store</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowToolsMenu(true)}
            className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 bg-white text-slate-700 rounded-xl text-sm font-bold hover:bg-slate-50 transition">
            <Settings2 className="w-4 h-4"/> Admin Tools
          </button>

          <button onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition shadow-md">
            <UserPlus className="w-4 h-4"/> Add Admin
          </button>
        </div>
      </div>

      {showToolsMenu && createPortal(
        <div className="fixed inset-0 z-[300] bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowToolsMenu(false)}>
          <div ref={toolsMenuRef} onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-black text-slate-900">Admin Tools</h2>
                <p className="text-xs text-slate-400 mt-0.5">Billing, capacity and access management</p>
              </div>
              <button onClick={() => setShowToolsMenu(false)} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400">
                <X className="w-5 h-5"/>
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">Billing &amp; Capacity</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { icon: CreditCard, label: "Buy Seats", desc: "Add more admin/staff login seats", color: "indigo", onClick: () => { setShowBuySeats(true); setShowToolsMenu(false); } },
                    { icon: CreditCard, label: "Buy POS Terminals", desc: "Add more POS terminal licenses", color: "sky", onClick: () => { setShowBuyPos(true); setShowToolsMenu(false); } },
                    { icon: Mail, label: "Invoice Email", desc: "Outgoing invoice email settings", color: "amber", onClick: () => { setShowInvoiceEmail(true); setShowToolsMenu(false); } },
                    { icon: MessageCircle, label: "WhatsApp Billing", desc: "AiSensy bill notification setup", color: "emerald", onClick: () => { setShowWhatsappBilling(true); setShowToolsMenu(false); } },
                  ].map(({ icon: Icon, label, desc, color, onClick }) => (
                    <button key={label} onClick={onClick}
                      className={`flex items-start gap-3 px-4 py-3 rounded-xl border border-slate-200 bg-white hover:shadow-md transition text-left ${TOOL_TILE_COLOR[color].hover}`}>
                      <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${TOOL_TILE_COLOR[color].icon}`}>
                        <Icon className="w-4 h-4"/>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-slate-900">{label}</span>
                        <span className="block text-xs text-slate-400 mt-0.5">{desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2">Access &amp; Data</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { icon: Users, label: "Staff Logins", desc: "Manage department-level staff logins", color: "fuchsia", onClick: () => { setShowStaffLogins(true); setShowToolsMenu(false); } },
                    { icon: ShieldCheck, label: "POS Terminal Access", desc: "Grant supervisor access per terminal", color: "rose", onClick: () => { setShowPosAccess(true); setShowToolsMenu(false); } },
                    { icon: UploadCloud, label: "Bulk Import", desc: "Import admins/staff via spreadsheet", color: "teal", onClick: () => { setShowBulkImport(true); setShowToolsMenu(false); } },
                  ].map(({ icon: Icon, label, desc, color, onClick }) => (
                    <button key={label} onClick={onClick}
                      className={`flex items-start gap-3 px-4 py-3 rounded-xl border border-slate-200 bg-white hover:shadow-md transition text-left ${TOOL_TILE_COLOR[color].hover}`}>
                      <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${TOOL_TILE_COLOR[color].icon}`}>
                        <Icon className="w-4 h-4"/>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-slate-900">{label}</span>
                        <span className="block text-xs text-slate-400 mt-0.5">{desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showBuySeats && (
        <BuySeatsModal onClose={() => setShowBuySeats(false)} onPurchased={fetchAll} />
      )}

      {showBuyPos && (
        <BuyPosModal onClose={() => setShowBuyPos(false)} onPurchased={fetchAll} />
      )}

      {showStaffLogins && (
        <StaffLoginsPanel stores={stores} onClose={() => setShowStaffLogins(false)} />
      )}
      {showPosAccess && <PosTerminalAccessModal stores={stores} onClose={() => setShowPosAccess(false)} />}
      {showInvoiceEmail && <InvoiceEmailSettingsModal onClose={() => setShowInvoiceEmail(false)} />}
      {showWhatsappBilling && <WhatsAppBillingSettingsModal onClose={() => setShowWhatsappBilling(false)} />}

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        {[
          ["Total",  admins.length,  "bg-slate-50  border-slate-200  text-slate-900"],
          ["HQ",     hqCount,        "bg-indigo-50 border-indigo-200 text-indigo-800"],
          ["Store",  storeCount,     "bg-teal-50   border-teal-200   text-teal-800"],
        ].map(([label, value, cls]) => (
          <div key={label} className={`rounded-xl border px-4 py-3 ${cls}`}>
            <p className="text-2xl font-black">{value}</p>
            <p className="text-xs font-semibold opacity-70 mt-0.5">{label} Admins</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
          <input type="text" placeholder="Search by name, email, department…"
            value={search} onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-400 outline-none bg-white"/>
        </div>
        <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
          {[["all","All"],["hq","HQ"],["store","Store"]].map(([val,label]) => (
            <button key={val} onClick={() => setFilterScope(val)}
              className={`px-4 py-1.5 text-xs font-bold rounded-lg transition ${filterScope===val?"bg-white text-indigo-700 shadow border border-slate-200":"text-slate-500 hover:text-slate-700"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                {["Admin","Scope","Departments","Permissions","Password","Status","Actions"].map(h => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {loading ? (
                <tr><td colSpan={7} className="py-14 text-center text-slate-400">
                  <div className="flex items-center justify-center gap-2">
                    <div className="w-5 h-5 border-2 border-slate-200 border-t-indigo-500 rounded-full animate-spin"/>Loading…
                  </div>
                </td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="py-14 text-center text-slate-400 text-sm">
                  {search ? "No admins match your search." : "No admins yet. Click \"Add Admin\" to create one."}
                </td></tr>
              ) : filtered.map(admin => {
                const isActive = admin.status === "ACTIVE" || admin.status === "Active";
                return (
                  <tr key={admin.id} className="hover:bg-slate-50/60 transition-colors">
                    {/* Name */}
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-400 to-purple-500 flex items-center justify-center text-white font-black text-xs shrink-0">
                          {admin.name?.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 text-sm">{admin.name}</p>
                          <p className="text-xs text-slate-400">{admin.email}</p>
                        </div>
                      </div>
                    </td>
                    {/* Scope */}
                    <td className="px-4 py-3.5">
                      <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${admin.scope==="hq"?"bg-indigo-100 text-indigo-700":"bg-teal-100 text-teal-700"}`}>
                        {admin.scope === "hq" ? "HQ" : admin.store_name || "Store"}
                      </span>
                    </td>
                    {/* Depts */}
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {admin.is_department_head && (
                          <span className="px-2 py-0.5 bg-indigo-600 text-white rounded-full text-xs font-bold">★ Head</span>
                        )}
                        {(admin.managedDepartments||[]).slice(0,2).map(d => (
                          <span key={d} className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full text-xs font-semibold">{deptLabel(d)}</span>
                        ))}
                        {(admin.managedDepartments||[]).length > 2 && (
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded-full text-xs">+{admin.managedDepartments.length-2}</span>
                        )}
                      </div>
                      {(admin.division || admin.section || admin.floor) && (
                        <p className="mt-1 text-[10px] text-slate-400">{[admin.division, admin.section, admin.floor].filter(Boolean).join(" · ")}</p>
                      )}
                    </td>
                    {/* Permissions */}
                    <td className="px-4 py-3.5">
                      <span className="text-xs font-semibold text-slate-600">
                        {(admin.permissions||[]).length} permission{(admin.permissions||[]).length!==1?"s":""}
                      </span>
                    </td>
                    {/* Password */}
                    <td className="px-4 py-3.5">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${admin.password_set?"bg-emerald-100 text-emerald-700":"bg-amber-100 text-amber-700"}`}>
                        {admin.password_set ? <CheckCircle className="w-3 h-3"/> : <Clock className="w-3 h-3"/>}
                        {admin.password_set ? "Set" : "Pending"}
                      </span>
                    </td>
                    {/* Status */}
                    <td className="px-4 py-3.5">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${isActive?"bg-emerald-100 text-emerald-700":admin.status==="PENDING"?"bg-amber-100 text-amber-700":"bg-red-100 text-red-700"}`}>
                        {isActive ? <CheckCircle className="w-3 h-3"/> : <XCircle className="w-3 h-3"/>}
                        {admin.status}
                      </span>
                    </td>
                    {/* Actions */}
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1">
                        <button onClick={() => setViewAdmin(admin)} className="p-1.5 hover:bg-indigo-50 rounded-lg text-indigo-500 transition" title="View">
                          <Eye className="w-4 h-4"/>
                        </button>
                        <button onClick={() => setEditAdmin(admin)} className="p-1.5 hover:bg-violet-50 rounded-lg text-violet-500 transition" title="Edit departments and permissions">
                          <Pencil className="w-4 h-4"/>
                        </button>
                        <button onClick={() => handleSuspend(admin)}
                          className={`p-1.5 rounded-lg transition ${isActive?"hover:bg-amber-50 text-amber-500":"hover:bg-emerald-50 text-emerald-500"}`}
                          title={isActive?"Suspend":"Activate"}>
                          {isActive ? <Lock className="w-4 h-4"/> : <Unlock className="w-4 h-4"/>}
                        </button>
                        <button onClick={() => handleDelete(admin)} className="p-1.5 hover:bg-red-50 rounded-lg text-red-400 transition" title="Delete">
                          <Trash2 className="w-4 h-4"/>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <StaffTasksPanel admins={admins} />

      {confirmDelete && createPortal((
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4" style={{zIndex:99999}}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <h3 className="text-base font-black text-slate-900 mb-2">Delete Admin?</h3>
            <p className="text-sm text-slate-600 mb-1">Delete <b>{confirmDelete.name}</b>?</p>
            {confirmDelete.is_department_head && (
              <p className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2">
                ⚠ {confirmDelete.name} is the head of {deptLabel(confirmDelete.managedDepartments?.[0] || confirmDelete.department)} — deleting them leaves that department without a head.
              </p>
            )}
            <p className="text-xs text-red-500 mb-5">This cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => setConfirmDelete(null)}
                className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">
                Cancel
              </button>
              <button onClick={confirmDoDelete}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 rounded-xl text-sm font-bold text-white transition">
                Yes, Delete
              </button>
            </div>
          </div>
        </div>
      ), document.body)}
      {showAdd && createPortal(<AddAdminModal onClose={() => setShowAdd(false)} onCreated={fetchAll} stores={stores} deptConfig={deptConfig} admins={admins} enabledDepartments={enabledDepartments}/>, document.body)}
      {showBulkImport && (
        <BulkStaffImportModal
          onClose={() => setShowBulkImport(false)}
          onImported={fetchAll}
          deptConfig={deptConfig}
          stores={stores}
          postJson={(path, body) => api(path, { method: "POST", body: JSON.stringify(body) })}
        />
      )}
      {viewAdmin && createPortal(<ViewAdminModal admin={viewAdmin} onClose={() => setViewAdmin(null)}/>, document.body)}
      {editAdmin && createPortal(<EditPermissionsModal admin={editAdmin} onClose={() => setEditAdmin(null)} onSaved={fetchAll} deptConfig={deptConfig} admins={admins} stores={stores} enabledDepartments={enabledDepartments}/>, document.body)}
    </div>
  );
}
