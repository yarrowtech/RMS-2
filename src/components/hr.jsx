import React, { useCallback, useEffect, useState } from "react";
import { getAdminName, getAdminScope, getStoreId, getStoreName, logoutOrReturnToDepartmentSelector } from "../utils/authRedirect";
import { API_BASE_URL } from "../config/api.js";
import {
  Users, Calendar, DollarSign, Clock, Plane, LogOut, Bell, X, Plus,
  Check, Search, RefreshCw, LogIn, BarChart3, UserPlus, AlertCircle, UploadCloud, Store, Trash2, Pencil, ListChecks, Settings,
} from "lucide-react";
import BulkStaffImportModal from "../utils/BulkStaffImportModal.jsx";
import BulkFloorStaffImportModal from "../utils/BulkFloorStaffImportModal.jsx";
import InternalNotificationBell from "./InternalNotificationBell.jsx";
import InternalChatPanel from "./InternalChatPanel.jsx";
import AdminSettings from "./Admin/AdminSettings.jsx";

function getAdminToken() {
  return (
    localStorage.getItem("admin_token") ||
    localStorage.getItem("access_token") ||
    localStorage.getItem("token") ||
    ""
  );
}

async function hrFetch(path, options = {}) {
  const token = getAdminToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || "Request failed.");
  return data;
}

const MENU = [
  { id: "dashboard", label: "Overview", icon: BarChart3 },
  { id: "employees", label: "People", icon: Users },
  { id: "floor-staff", label: "Floor Staff", icon: Store },
  { id: "tasks", label: "Tasks", icon: ListChecks },
  { id: "attendance", label: "Attendance", icon: Clock },
  { id: "leaves", label: "Leave Centre", icon: Calendar },
  { id: "salary", label: "Payroll", icon: DollarSign },
  { id: "holidays", label: "Holiday Calendar", icon: Plane },
];

// Every id a HR staff login's permissions array can hold to narrow which HR
// tabs it sees -- see StaffLoginsPanel.jsx's DEPARTMENT_TAB_PERMISSIONS.HR.
// "settings" is never gated, same convention as Inventory/Cashier/Marketing.
const HR_TAB_IDS = MENU.map((m) => m.id);

function getStaffHrTabs() {
  if (localStorage.getItem("auth_kind") !== "staff") return [];
  try {
    const cached = JSON.parse(localStorage.getItem("admin_login_data") || "{}");
    const perms = Array.isArray(cached.permissions) ? cached.permissions : [];
    return perms.filter((p) => HR_TAB_IDS.includes(p));
  } catch {
    return [];
  }
}

function StaffNoAccess({ label }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <AlertCircle className="mx-auto h-8 w-8 text-rose-500" />
      <p className="mt-3 font-bold text-slate-800">Not available on this login</p>
      <p className="mt-1 text-sm text-slate-500">This staff login doesn't have access to {label}. Ask your admin to grant it under Staff Logins.</p>
    </div>
  );
}

const HR_UI_STYLES = `
  .hr-workspace {
    min-height: 100vh;
    color: #17213a;
    background: radial-gradient(circle at 88% -8%, rgba(45, 212, 191, .16), transparent 32rem), radial-gradient(circle at 38% 0%, rgba(99, 102, 241, .10), transparent 31rem), #f5f7fb;
  }
  .hr-workspace .hr-sidebar { width: 280px; background: linear-gradient(165deg, #111c3a 0%, #142a4b 50%, #0b766f 145%); box-shadow: 14px 0 40px rgba(15, 23, 42, .10); }
  .hr-workspace .hr-brand { border: 1px solid rgba(255,255,255,.13); background: rgba(255,255,255,.065); box-shadow: inset 0 1px 0 rgba(255,255,255,.08); }
  .hr-workspace .hr-nav-item { color: #bfccdf; border: 1px solid transparent; }
  .hr-workspace .hr-nav-item:hover { background: rgba(255,255,255,.075); color: #fff; }
  .hr-workspace .hr-nav-item-active { color: #fff; border-color: rgba(94,234,212,.22); background: linear-gradient(90deg, rgba(20,184,166,.34), rgba(99,102,241,.26)); box-shadow: 0 8px 18px rgba(2,6,23,.18); }
  .hr-workspace .hr-content { min-width: 0; }
  .hr-workspace .hr-header { background: rgba(255,255,255,.86); border-bottom: 1px solid #e5eaf2; backdrop-filter: blur(14px); }
  .hr-workspace .hr-panel { background: rgba(255,255,255,.94); border: 1px solid #e2e8f0; border-radius: 20px; box-shadow: 0 14px 35px rgba(15,23,42,.07); }
  .hr-workspace .hr-panel > div:first-child { border-color: #e7edf5; }
  .hr-workspace input, .hr-workspace select, .hr-workspace textarea { border-color: #d9e2ef; background: #fbfcfe; color: #17213a; box-shadow: 0 1px 2px rgba(15,23,42,.02); }
  .hr-workspace input:focus, .hr-workspace select:focus, .hr-workspace textarea:focus { outline: none; border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,.12); }
  .hr-workspace table thead { background: #f6f8fc; }
  .hr-workspace table th { color: #66748d; font-size: .68rem; letter-spacing: .07em; }
  .hr-workspace table td { color: #3b4860; }
  .hr-workspace table tbody tr { transition: background .16s ease; }
  .hr-workspace table tbody tr:hover { background: #f8fbff !important; }
  .hr-workspace .hr-stat-card { border: 1px solid #e4eaf2; background: rgba(255,255,255,.92); border-radius: 18px; box-shadow: 0 12px 26px rgba(15,23,42,.055); }
  .hr-workspace .hr-stat-icon { border-radius: 14px; }
  @media (max-width: 900px) { .hr-workspace .hr-sidebar { width: 76px; } .hr-workspace .hr-brand-copy, .hr-workspace .hr-nav-label, .hr-workspace .hr-sidebar-note { display: none; } .hr-workspace .hr-nav-item { justify-content: center; padding-left: 0; padding-right: 0; } .hr-workspace .hr-nav-item svg { margin-right: 0; } }
`;

function ErrorBanner({ message }) {
  if (!message) return null;
  return <div className="text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mb-4">⚠ {message}</div>;
}

/* ── Dashboard ── */

function HRWorkflowGuide({ tab }) {
  const isStore = getAdminScope() === "store";
  const storeName = getStoreName() || "this store";
  const copy = {
    dashboard: {
      title: isStore ? "Store HR workflow" : "HQ HR workflow",
      steps: isStore
        ? [
            `Review ${storeName}'s people count, attendance, leave and pending actions every day.`,
            "Use People and Floor Staff to keep the store team structure clean before tracking attendance/payroll.",
            "Escalate missing staff, leave conflicts or payroll issues to HQ HR when they affect company policy.",
          ]
        : [
            "Use this overview to monitor people operations across the tenant/company.",
            "Create HQ HR or Store HR users from admin management, then let HR maintain people, attendance, leave and payroll.",
            "Use the counts here as a quick health check before reviewing detailed tabs.",
          ],
    },
    employees: {
      title: isStore ? "How Store HR uses People" : "How HQ HR uses People",
      steps: isStore
        ? [
            "Add store login staff such as Store Manager, Cashier Head, Inventory Head or Department Head.",
            "Assign store department, division, section and floor so responsibility is clear on the store floor.",
            "Use Bulk Import when many store employees need login accounts at once.",
          ]
        : [
            "Maintain company-wide HR/admin staff and create store-scoped HR or department admins when needed.",
            "For store employees, select the correct store first so access stays branch-specific.",
            "Department head marking helps the right person assign and review staff tasks.",
          ],
    },
    "floor-staff": {
      title: isStore ? "How Store HR manages Floor Staff" : "How HQ HR reviews Floor Staff",
      steps: isStore
        ? [
            "Add salespeople, promoters, helpers and floor team members who do not need RMS login.",
            "Place them by store department, division, section and floor, for example Men's - Jeans - Flared - Ground Floor.",
            "Keep status updated so attendance, floor coverage and supervisor responsibility stay clean.",
          ]
        : [
            "Review non-login floor manpower across stores without giving everyone system access.",
            "Use this as the master manpower view for sales floor coverage, sections and roles.",
            "Store HR should maintain daily floor staff details; HQ should audit structure and gaps.",
          ],
    },
    tasks: {
      title: isStore ? "How Store HR uses Tasks" : "How HQ HR uses Tasks",
      steps: isStore
        ? [
            "Department heads or Store HR assign operational tasks to store staff with due dates and priority.",
            "Staff can update their own task status from Open to In progress to Done.",
            "Use this for joining formalities, roster corrections, floor audits and daily HR follow-ups.",
          ]
        : [
            "HQ HR can assign and monitor HR tasks across eligible staff and departments.",
            "Use tasks for policy rollouts, document collection, payroll corrections and store follow-ups.",
            "Store-scoped users remain limited to their own store so enterprise control stays safe.",
          ],
    },
    attendance: {
      title: isStore ? "Store attendance workflow" : "HQ attendance workflow",
      steps: isStore
        ? [
            "Staff can check in and check out; Store HR can correct Present, Late, Absent or On Leave for the selected date.",
            "Use the date picker to audit today's shift or any previous day.",
            "Attendance records feed HR review and payroll calculation, so fix exceptions before month closing.",
          ]
        : [
            "HQ HR can review attendance across the tenant, with store scope applied where relevant.",
            "Use manual correction only for approved exceptions like missed punch, leave approval or store duty changes.",
            "Check attendance before payroll so salary records do not depend on wrong presence data.",
          ],
    },
    leaves: {
      title: isStore ? "Store leave workflow" : "HQ leave workflow",
      steps: isStore
        ? [
            "Employees submit leave with dates and reason; Store HR reviews pending requests for store coverage.",
            "Approve only when staffing is enough for that day/shift, otherwise reject or ask for change.",
            "Approved leave appears in HR counts and can be reflected in attendance/payroll review.",
          ]
        : [
            "HQ HR reviews leave policy and high-level leave activity across stores/departments.",
            "Use approval/rejection to keep leave records official before attendance and payroll are finalised.",
            "For enterprise use, store managers handle local coverage while HQ keeps policy control.",
          ],
    },
    salary: {
      title: isStore ? "Store payroll workflow" : "HQ payroll workflow",
      steps: isStore
        ? [
            "Enter basic salary, allowances and deductions for the selected employee and month if store payroll is delegated.",
            "Confirm attendance and approved leaves first, then save salary records.",
            "Net salary is calculated from Basic + Allowances - Deductions.",
          ]
        : [
            "HQ HR/payroll maintains monthly salary records after attendance and leave checks are complete.",
            "Use salary records as HR payroll preparation; finance payout integration can come later.",
            "Keep sensitive salary changes limited to authorised HR users only.",
          ],
    },
    holidays: {
      title: isStore ? "Store holiday workflow" : "HQ holiday workflow",
      steps: isStore
        ? [
            "Store HR can view company holidays but cannot change them here.",
            "Use this calendar while planning rosters, weekly offs and store coverage.",
            "If a local holiday is missing, request HQ HR to add it officially.",
          ]
        : [
            "HQ HR creates company-wide, national, optional or special holidays for the tenant.",
            "These dates guide attendance, leave planning, rosters and payroll review.",
            "Keep holidays updated before publishing monthly schedules to stores.",
          ],
    },
  };
  const guide = copy[tab] || copy.dashboard;
  return (
    <div className="mb-5 rounded-2xl border border-teal-100 bg-gradient-to-br from-teal-50 via-white to-indigo-50 p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[.18em] text-teal-700">Workflow guide</p>
          <h3 className="mt-1 text-sm font-black text-slate-900">{guide.title}</h3>
        </div>
        <span className="w-fit rounded-full border border-teal-200 bg-white px-3 py-1 text-[11px] font-bold text-teal-700">
          {isStore ? "Store level" : "HQ level"}
        </span>
      </div>
      <div className="mt-3 grid gap-2 md:grid-cols-3">
        {guide.steps.map((step, idx) => (
          <div key={idx} className="rounded-xl border border-white/70 bg-white/75 px-3 py-2 text-xs leading-relaxed text-slate-600 shadow-sm">
            <span className="mr-1 font-black text-teal-700">{idx + 1}.</span>{step}
          </div>
        ))}
      </div>
    </div>
  );
}

function DashboardView() {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    hrFetch("/api/hr/dashboard").then((r) => setStats(r.data)).catch((e) => setError(e.message));
  }, []);

  const cards = [
    { label: "Team members", helper: "Active people in this workspace", value: stats?.total_employees, icon: Users, iconClass: "bg-indigo-50 text-indigo-600", accent: "bg-indigo-500" },
    { label: "Present today", helper: "Checked in or marked present", value: stats?.present_today, icon: Clock, iconClass: "bg-emerald-50 text-emerald-600", accent: "bg-emerald-500" },
    { label: "On leave", helper: "Approved leave for today", value: stats?.on_leave_today, icon: Calendar, iconClass: "bg-amber-50 text-amber-600", accent: "bg-amber-500" },
    { label: "Needs review", helper: "Pending leave requests", value: stats?.pending_leave_requests, icon: Bell, iconClass: "bg-violet-50 text-violet-600", accent: "bg-violet-500" },
  ];

  return (
    <div className="space-y-6">
      <ErrorBanner message={error} />
      <HRWorkflowGuide tab="dashboard" />
      <section className="overflow-hidden rounded-[22px] border border-slate-200 bg-gradient-to-br from-slate-900 via-slate-800 to-teal-900 px-6 py-7 text-white shadow-[0_16px_35px_rgba(15,23,42,.14)] sm:px-8">
        <p className="text-[11px] font-bold uppercase tracking-[.18em] text-teal-200">Workforce pulse</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h3 className="text-2xl font-bold tracking-tight">Your people operations, at a glance.</h3>
            <p className="mt-1 text-sm text-slate-300">Monitor attendance, leave activity and payroll readiness from one workspace.</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/10 px-4 py-2 text-sm font-semibold text-teal-100">Live department data</div>
        </div>
      </section>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, helper, value, icon: Icon, iconClass, accent }) => (
          <article key={label} className="hr-stat-card relative overflow-hidden p-5">
            <div className={`absolute left-0 top-0 h-1 w-full ${accent}`} />
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[.1em] text-slate-500">{label}</p>
                <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900">{value ?? "—"}</p>
                <p className="mt-1 text-xs text-slate-500">{helper}</p>
              </div>
              <span className={`hr-stat-icon flex h-11 w-11 items-center justify-center ${iconClass}`}><Icon className="h-5 w-5" /></span>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
const INP2 = "w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400 transition bg-white";
const LBL2 = "block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5";

// Distinct previously-typed values for one store, so Division/Section/Floor
// stay consistent instead of every admin spelling "Menswear" differently.
function orgValuesForStore(list, storeId, key) {
  if (!storeId) return [];
  return [...new Set(
    list
      .filter((e) => e.store_id === storeId && e[key])
      .map((e) => e[key])
  )].sort();
}

/* ── Add Staff modal — store HR (and HQ HR) can create staff without
   needing Admin Management, which store-scoped HR can't reach anyway. ── */
function AddStaffModal({ onClose, onCreated, employees = [] }) {
  const ownScope = getAdminScope();
  const ownStoreId = getStoreId();
  const isStoreScope = ownScope === "store";

  const [deptConfig, setDeptConfig] = useState(null);
  const [stores, setStores] = useState([]);
  const [form, setForm] = useState({
    name: "", email: "", phone: "",
    scope: isStoreScope ? "store" : "hq",
    store_id: isStoreScope ? ownStoreId : "",
    managedDepartments: [],
    store_department: "", division: "", section: "", floor: "", is_department_head: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const storeDepartmentOptions = orgValuesForStore(employees, form.store_id, "store_department");
  const divisionOptions = orgValuesForStore(employees, form.store_id, "division");
  const sectionOptions  = orgValuesForStore(employees, form.store_id, "section");
  const floorOptions    = orgValuesForStore(employees, form.store_id, "floor");

  useEffect(() => {
    hrFetch("/hq/departments").then((res) => setDeptConfig(res.data)).catch(() => {});
    if (!isStoreScope) hrFetch("/hq/stores").then((res) => setStores(res.data || [])).catch(() => {});
  }, [isStoreScope]);

  const formScopeIsStore = form.scope === "store";
  const depts = formScopeIsStore ? (deptConfig?.store_departments || []) : (deptConfig?.hq_departments || []);
  const defaultPerms = deptConfig?.store_department_default_permissions || {};

  const toggleDept = (id) => setForm((f) => {
    const has = f.managedDepartments.includes(id);
    return { ...f, managedDepartments: has ? f.managedDepartments.filter((d) => d !== id) : [...f.managedDepartments, id] };
  });

  const submit = async () => {
    if (!form.name.trim() || !form.email.trim() || !form.managedDepartments.length) {
      setError("Name, email and at least one department are required.");
      return;
    }
    if (formScopeIsStore && !form.store_id) { setError("Select a store."); return; }
    setSaving(true); setError("");
    try {
      const permissions = [...new Set(form.managedDepartments.flatMap((d) => defaultPerms[d] || []))];
      await hrFetch("/hq/admins", {
        method: "POST",
        body: JSON.stringify({
          name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(),
          scope: form.scope, managedDepartments: form.managedDepartments, permissions,
          store_id: formScopeIsStore ? form.store_id : null,
          store_department: form.store_department.trim(), division: form.division.trim(), section: form.section.trim(), floor: form.floor.trim(),
          is_department_head: form.is_department_head,
        }),
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err.message || "Could not create staff.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl flex flex-col" style={{ maxHeight: "88dvh", overflow: "hidden" }}>
        <div className="bg-gradient-to-r from-slate-800 to-slate-900 px-6 py-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-400/20 flex items-center justify-center"><UserPlus className="w-5 h-5 text-teal-300" /></div>
            <div>
              <h2 className="text-lg font-bold text-white">Add Staff</h2>
              <p className="text-xs text-slate-400">{isStoreScope ? `For ${getStoreName() || "your store"}` : "Creates an account and sends setup email"}</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-2 rounded-lg hover:bg-white/10 transition"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4" style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
          {error && <p className="text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{error}</p>}
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className={LBL2}>Full Name *</label>
              <input className={INP2} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Rahul Sharma" />
            </div>
            <div>
              <label className={LBL2}>Email *</label>
              <input type="email" className={INP2} value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="staff@company.com" />
            </div>
            <div>
              <label className={LBL2}>Phone</label>
              <input className={INP2} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+91 98765 43210" />
            </div>
          </div>

          {!isStoreScope && (
            <div>
              <label className={LBL2}>Store</label>
              <select className={INP2} value={form.store_id} onChange={(e) => setForm((f) => ({ ...f, scope: "store", store_id: e.target.value }))}>
                <option value="">— Select store / branch —</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
              </select>
              <p className="mt-1 text-[11px] text-slate-400">Leave blank to create an HQ-level HR staff instead of store staff.</p>
            </div>
          )}

          <div>
            <label className={LBL2}>Departments *</label>
            {!deptConfig ? (
              <div className="text-xs text-slate-400 py-3 text-center">Loading departments…</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {depts.map((deptId) => {
                  const active = form.managedDepartments.includes(deptId);
                  return (
                    <button key={deptId} type="button" onClick={() => toggleDept(deptId)}
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold text-left transition-all flex items-center gap-2 ${active ? "border-teal-400 bg-teal-50 text-teal-700" : "border-slate-200 text-slate-600 hover:border-slate-300 bg-white"}`}>
                      <div className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${active ? "bg-teal-500 border-teal-500" : "border-slate-300"}`}>
                        {active && <Check className="w-3 h-3 text-white" />}
                      </div>
                      {deptId}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {formScopeIsStore && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <p className={LBL2}>Org placement <span className="text-slate-400 font-normal normal-case tracking-normal">— optional</span></p>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={LBL2}>Division</label>
                  <input className={INP2} list="staff-division-options" value={form.division} onChange={(e) => setForm((f) => ({ ...f, division: e.target.value }))} placeholder="e.g. Menswear" />
                  <datalist id="staff-division-options">{divisionOptions.map((v) => <option key={v} value={v} />)}</datalist>
                </div>
                <div>
                  <label className={LBL2}>Section</label>
                  <input className={INP2} list="staff-section-options" value={form.section} onChange={(e) => setForm((f) => ({ ...f, section: e.target.value }))} placeholder="e.g. Billing" />
                  <datalist id="staff-section-options">{sectionOptions.map((v) => <option key={v} value={v} />)}</datalist>
                </div>
                <div>
                  <label className={LBL2}>Floor</label>
                  <input className={INP2} list="staff-floor-options" value={form.floor} onChange={(e) => setForm((f) => ({ ...f, floor: e.target.value }))} placeholder="e.g. Ground Floor" />
                  <datalist id="staff-floor-options">{floorOptions.map((v) => <option key={v} value={v} />)}</datalist>
                </div>
              </div>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input type="checkbox" checked={form.is_department_head} onChange={(e) => setForm((f) => ({ ...f, is_department_head: e.target.checked }))} className="w-4 h-4 rounded border-slate-300 text-teal-600 focus:ring-teal-400" />
                <span className="text-sm font-semibold text-slate-700">Make reporting head for this RMS access role</span>
              </label>
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-slate-100 flex gap-3" style={{ flexShrink: 0 }}>
          <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Cancel</button>
          <button onClick={submit} disabled={saving} className="flex-1 py-2.5 bg-gradient-to-r from-teal-600 to-teal-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50">
            {saving ? "Creating…" : "Create Staff & Send Email"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Employees ── */
function EmployeesView() {
  const [employees, setEmployees] = useState([]);
  const [floorStaff, setFloorStaff] = useState([]);
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ join_date: "", employment_type: "Full-time", notes: "" });
  const [saving, setSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [storeEntryModal, setStoreEntryModal] = useState(null);
  const [transferFor, setTransferFor] = useState(null);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const isStoreHr = getAdminScope() === "store";
  const ownStoreId = isStoreHr ? getStoreId() : "";

  const fetchEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hrFetch("/api/hr/employees");
      setEmployees(res.data || []);
      if (getAdminScope() === "store") {
        const floorRes = await hrFetch("/api/hr/floor-staff");
        setFloorStaff(res.data ? (floorRes.data || []) : []);
        setStores([]);
      } else {
        setFloorStaff([]);
        const storeRes = await hrFetch("/hq/stores").catch(() => ({ data: [] }));
        setStores(storeRes.data || []);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchEmployees(); }, [fetchEmployees]);

  const startEdit = (emp) => {
    setEditing(emp.id);
    setForm({ join_date: emp.join_date || "", employment_type: emp.employment_type || "Full-time", notes: emp.notes || "" });
  };

  const save = async (id) => {
    setSaving(true);
    try {
      await hrFetch(`/api/hr/employees/${id}/profile`, { method: "PATCH", body: JSON.stringify(form) });
      setEditing(null);
      await fetchEmployees();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const loginRows = employees.map((e) => ({ ...e, record_type: "login" }));
  const floorRows = floorStaff.map((s) => ({
    ...s,
    record_type: "entry",
    email: s.phone || "No RMS login",
    department: s.role || "Store staff",
    scope: "store",
    status: s.status || "Active",
    employment_type: "Store entry",
    join_date: s.created_at ? String(s.created_at).slice(0, 10) : "",
  }));
  const peopleRows = isStoreHr ? [...loginRows, ...floorRows] : loginRows;
  const filtered = peopleRows.filter((e) =>
    (e.name || "").toLowerCase().includes(search.toLowerCase()) ||
    (e.email || "").toLowerCase().includes(search.toLowerCase()) ||
    (e.phone || "").toLowerCase().includes(search.toLowerCase()) ||
    (e.department || "").toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="hr-panel overflow-hidden">
      <ErrorBanner message={error} />
      <div className="p-6 border-b">
        <HRWorkflowGuide tab="employees" />
        <div className="flex items-center justify-between mb-4 gap-3">
          <div>
            <h2 className="text-2xl font-semibold">Employee Directory</h2>
            <p className="text-xs text-slate-400">{isStoreHr ? "Store employee entries live here; HQ controls RMS login accounts." : "HQ HR creates login staff and store-scoped HR/admin accounts."}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={() => setShowBulkImport(true)}
              className="inline-flex items-center gap-2 px-4 py-2 border border-teal-200 bg-teal-50 text-teal-700 rounded-xl text-sm font-bold hover:bg-teal-100 transition">
              <UploadCloud className="w-4 h-4" /> {isStoreHr ? "Bulk Employee Entries" : "Bulk Login Staff"}
            </button>
            <button onClick={() => isStoreHr ? setStoreEntryModal("new") : setShowAdd(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-teal-600 to-teal-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition">
              <UserPlus className="w-4 h-4" /> {isStoreHr ? "Add Employee Entry" : "Add Login Staff"}
            </button>
          </div>
        </div>
        {showAdd && <AddStaffModal onClose={() => setShowAdd(false)} onCreated={fetchEmployees} employees={employees} />}
        {transferFor && (
          <TransferEmployeeModal
            employee={transferFor}
            stores={stores}
            onClose={() => setTransferFor(null)}
            onTransferred={fetchEmployees}
          />
        )}
        {storeEntryModal && (
          <FloorStaffModal
            onClose={() => setStoreEntryModal(null)}
            onSaved={fetchEmployees}
            existing={storeEntryModal === "new" ? null : storeEntryModal}
            ownStoreId={ownStoreId}
            employees={[...employees, ...floorStaff]}
          />
        )}
        {showBulkImport && (
          <BulkStaffImportModal
            onClose={() => setShowBulkImport(false)}
            onImported={fetchEmployees}
            lockedStoreId={getAdminScope() === "store" ? getStoreId() : ""}
            postJson={(path, body) => hrFetch(path, { method: "POST", body: JSON.stringify(body) })}
            getToken={getAdminToken}
          />
        )}
        <div className="relative">
          <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input type="text" placeholder="Search employees…" value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
        </div>
      </div>
      {loading ? (
        <div className="flex justify-center py-16"><RefreshCw className="w-6 h-6 text-slate-300 animate-spin" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Name</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Role / Access</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Store</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Join date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Type</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {filtered.map((emp) => (
                <tr key={emp.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4">
                    <div className="font-medium">{emp.name}</div>
                    <div className="text-sm text-gray-500">{emp.record_type === "entry" ? (emp.phone || "No login account") : emp.email}</div>
                    {emp.record_type === "entry" && <span className="mt-1 inline-flex rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-700">Employee entry only</span>}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-1.5">
                      {emp.is_department_head && <span className="px-1.5 py-0.5 bg-indigo-600 text-white rounded-full text-[10px] font-bold">★</span>}
                      {emp.department}
                    </div>
                    {(emp.division || emp.section || emp.floor) && (
                      <p className="mt-0.5 text-[11px] text-slate-400">{[emp.division, emp.section, emp.floor].filter(Boolean).join(" · ")}</p>
                    )}
                  </td>
                  <td className="px-6 py-4">{emp.store_name || (emp.scope === "hq" ? "HQ" : "—")}</td>
                  <td className="px-6 py-4">
                    {editing === emp.id ? (
                      <input type="date" value={form.join_date} onChange={(e) => setForm((f) => ({ ...f, join_date: e.target.value }))}
                        className="border border-gray-300 rounded px-2 py-1 text-sm" />
                    ) : (emp.join_date || "—")}
                  </td>
                  <td className="px-6 py-4">
                    {editing === emp.id ? (
                      <select value={form.employment_type} onChange={(e) => setForm((f) => ({ ...f, employment_type: e.target.value }))}
                        className="border border-gray-300 rounded px-2 py-1 text-sm">
                        <option>Full-time</option><option>Part-time</option><option>Contract</option>
                      </select>
                    ) : emp.employment_type}
                  </td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-1 rounded-full text-xs ${emp.status === "ACTIVE" || emp.status === "Active" ? "bg-green-100 text-green-800" : "bg-yellow-100 text-yellow-800"}`}>{emp.status}</span>
                  </td>
                  <td className="px-6 py-4">
                    {editing === emp.id ? (
                      <div className="flex gap-2">
                        <button onClick={() => save(emp.id)} disabled={saving} className="text-emerald-600 hover:text-emerald-800 text-xs font-bold">{saving ? "Saving…" : "Save"}</button>
                        <button onClick={() => setEditing(null)} className="text-gray-500 hover:text-gray-700 text-xs font-bold">Cancel</button>
                      </div>
                    ) : (
                      <button onClick={() => startEdit(emp)} className="text-blue-600 hover:text-blue-800 text-xs font-bold">Edit</button>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="px-6 py-10 text-center text-sm text-gray-400">No employees found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Floor Staff — HR-tracked people with no system login (e.g. salespeople).
   Separate list from Employees: no email, no password, no admin seat. ── */
function FloorStaffModal({ onClose, onSaved, existing, ownStoreId, employees }) {
  const isStoreScope = Boolean(ownStoreId);
  const [form, setForm] = useState({
    name: existing?.name || "", phone: existing?.phone || "", role: existing?.role || "",
    store_department: existing?.store_department || "", division: existing?.division || "", section: existing?.section || "", floor: existing?.floor || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const storeDepartmentOptions = orgValuesForStore(employees, ownStoreId, "store_department");
  const divisionOptions = orgValuesForStore(employees, ownStoreId, "division");
  const sectionOptions  = orgValuesForStore(employees, ownStoreId, "section");
  const floorOptions    = orgValuesForStore(employees, ownStoreId, "floor");

  const submit = async () => {
    if (!form.name.trim()) { setError("Name is required."); return; }
    setSaving(true); setError("");
    try {
      if (existing) {
        await hrFetch(`/api/hr/floor-staff/${existing.id}`, { method: "PATCH", body: JSON.stringify(form) });
      } else {
        await hrFetch("/api/hr/floor-staff", { method: "POST", body: JSON.stringify({ ...form, store_id: ownStoreId }) });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message || "Could not save this record.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5" style={{ zIndex: 99999 }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg flex flex-col" style={{ maxHeight: "88dvh", overflow: "hidden" }}>
        <div className="bg-gradient-to-r from-slate-800 to-slate-900 px-6 py-5 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-bold text-white">{existing ? "Edit Floor Staff" : "Add Floor Staff"}</h2>
            <p className="text-xs text-slate-400">No login required — just an HR record for tracking</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-2 rounded-lg hover:bg-white/10 transition"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-3" style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
          {error && <p className="text-xs text-red-500 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{error}</p>}
          {!isStoreScope && !existing && <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Only store HR can add floor staff directly — head office HR can view but not create them here yet.</p>}
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className={LBL2}>Full Name *</label>
              <input className={INP2} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Priya Sharma" />
            </div>
            <div>
              <label className={LBL2}>Phone</label>
              <input className={INP2} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="+91 98765 43210" />
            </div>
            <div>
              <label className={LBL2}>Role</label>
              <input className={INP2} value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))} placeholder="e.g. Sales Associate" />
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="mb-3 text-[11px] font-bold text-slate-500">Store placement example: Department = Men's, Division = Jeans, Section = Flared, Floor = Ground Floor.</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LBL2}>Store Department</label>
                <input className={INP2} list="floor-store-department-options" value={form.store_department} onChange={(e) => setForm((f) => ({ ...f, store_department: e.target.value }))} placeholder="e.g. Men's" />
                <datalist id="floor-store-department-options">{storeDepartmentOptions.map((v) => <option key={v} value={v} />)}</datalist>
              </div>
              <div>
                <label className={LBL2}>Division</label>
                <input className={INP2} list="floor-division-options" value={form.division} onChange={(e) => setForm((f) => ({ ...f, division: e.target.value }))} placeholder="e.g. Jeans" />
                <datalist id="floor-division-options">{divisionOptions.map((v) => <option key={v} value={v} />)}</datalist>
              </div>
              <div>
                <label className={LBL2}>Section</label>
                <input className={INP2} list="floor-section-options" value={form.section} onChange={(e) => setForm((f) => ({ ...f, section: e.target.value }))} placeholder="e.g. Flared / Long" />
                <datalist id="floor-section-options">{sectionOptions.map((v) => <option key={v} value={v} />)}</datalist>
              </div>
              <div>
                <label className={LBL2}>Floor</label>
                <input className={INP2} list="floor-floor-options" value={form.floor} onChange={(e) => setForm((f) => ({ ...f, floor: e.target.value }))} placeholder="e.g. Ground Floor" />
                <datalist id="floor-floor-options">{floorOptions.map((v) => <option key={v} value={v} />)}</datalist>
              </div>
            </div>
          </div>
        </div>
        <div className="px-5 py-4 border-t border-slate-100 flex gap-3" style={{ flexShrink: 0 }}>
          <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Cancel</button>
          <button onClick={submit} disabled={saving || (!isStoreScope && !existing)} className="flex-1 py-2.5 bg-gradient-to-r from-teal-600 to-teal-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50">
            {saving ? "Saving…" : existing ? "Save Changes" : "Add Floor Staff"}
          </button>
        </div>
      </div>
    </div>
  );
}

function FloorStaffView() {
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState("");
  const [modalFor, setModalFor] = useState(null); // null | "new" | staff object
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const ownStoreId = getAdminScope() === "store" ? getStoreId() : "";

  const fetchStaff = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hrFetch("/api/hr/floor-staff");
      setStaff(res.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchStaff(); }, [fetchStaff]);

  const doDelete = async () => {
    const target = confirmDelete;
    setConfirmDelete(null);
    try {
      await hrFetch(`/api/hr/floor-staff/${target.id}`, { method: "DELETE" });
      await fetchStaff();
    } catch (err) {
      setError(err.message);
    }
  };

  const filtered = staff.filter((s) => s.name.toLowerCase().includes(search.toLowerCase()) || (s.role || "").toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="hr-panel overflow-hidden">
      <ErrorBanner message={error} />
      <div className="p-6 border-b">
        <HRWorkflowGuide tab="floor-staff" />
        <div className="flex items-center justify-between mb-4 gap-3">
          <div>
            <h2 className="text-2xl font-semibold">Floor Staff</h2>
            <p className="text-xs text-slate-400">Salespeople and other floor staff — tracked here, no system login needed.</p>
          </div>
          <div className="hidden sm:block rounded-xl border border-teal-100 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-700">
            Add new employees from People tab
          </div>
        </div>
        <div className="relative">
          <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input type="text" placeholder="Search floor staff…" value={search} onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
        </div>
      </div>
      {loading ? (
        <div className="flex justify-center py-16"><RefreshCw className="w-6 h-6 text-slate-300 animate-spin" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Name</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Role</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Placement</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Store</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4"><div className="font-medium">{s.name}</div><div className="text-sm text-gray-500">{s.phone || "—"}</div></td>
                  <td className="px-6 py-4">{s.role || "—"}</td>
                  <td className="px-6 py-4 text-sm text-slate-500">{[s.division, s.section, s.floor].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-6 py-4">{s.store_name || "—"}</td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-1 rounded-full text-xs ${s.status === "Active" ? "bg-green-100 text-green-800" : "bg-yellow-100 text-yellow-800"}`}>{s.status}</span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-3">
                      <button onClick={() => setModalFor(s)} className="text-blue-600 hover:text-blue-800" title="Edit"><Pencil className="w-4 h-4" /></button>
                      <button onClick={() => setConfirmDelete(s)} className="text-rose-500 hover:text-rose-700" title="Remove"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-10 text-center text-sm text-gray-400">No floor staff yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {modalFor && (
        <FloorStaffModal
          onClose={() => setModalFor(null)}
          onSaved={fetchStaff}
          existing={modalFor}
          ownStoreId={ownStoreId || modalFor.store_id}
          employees={staff}
        />
      )}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4" style={{ zIndex: 99999 }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <h3 className="text-base font-black text-slate-900 mb-2">Remove {confirmDelete.name}?</h3>
            <p className="text-xs text-red-500 mb-5">This cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => setConfirmDelete(null)} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Cancel</button>
              <button onClick={doDelete} className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 rounded-xl text-sm font-bold text-white transition">Yes, Remove</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Staff Tasks ── */
const TASK_PRIORITY_CFG = {
  low: "bg-slate-100 text-slate-600", medium: "bg-blue-50 text-blue-700",
  high: "bg-amber-50 text-amber-700", urgent: "bg-rose-50 text-rose-700",
};
const TASK_STATUS_CFG = {
  open: "bg-slate-50 border-slate-200 text-slate-700",
  in_progress: "bg-blue-50 border-blue-200 text-blue-700",
  done: "bg-emerald-50 border-emerald-200 text-emerald-700",
};

function AssignTaskModal({ staff, onClose, onAssigned }) {
  const [form, setForm] = useState({ title: "", details: "", assigned_to: "", priority: "medium", due_date: "" });
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!form.title.trim()) { setSaving(false); return; }
    if (!form.assigned_to) return;
    setSaving(true);
    try {
      await hrFetch("/staff-tasks", { method: "POST", body: JSON.stringify(form) });
      onAssigned();
      onClose();
    } catch (e) { window.alert(e.message || "Could not assign task."); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden">
        <div className="bg-gradient-to-r from-teal-600 to-indigo-700 px-6 py-5 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Assign Task</h2>
          <button onClick={onClose} className="text-white/80 hover:text-white"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Assign to *</label>
            <select className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-400"
              value={form.assigned_to} onChange={(e) => setForm((p) => ({ ...p, assigned_to: e.target.value }))}>
              <option value="">Select staff…</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name} — {s.department}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Title *</label>
            <input className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-400"
              value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="e.g. Complete joining formalities" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Details</label>
            <textarea className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-400"
              rows={3} value={form.details} onChange={(e) => setForm((p) => ({ ...p, details: e.target.value }))} placeholder="Optional context" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Priority</label>
              <select className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-400"
                value={form.priority} onChange={(e) => setForm((p) => ({ ...p, priority: e.target.value }))}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-widest mb-1.5">Due date</label>
              <input type="date" className="w-full h-11 px-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-400"
                value={form.due_date} onChange={(e) => setForm((p) => ({ ...p, due_date: e.target.value }))} />
            </div>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-slate-100 flex gap-3">
          <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition">Cancel</button>
          <button onClick={submit} disabled={saving} className="flex-1 py-2.5 bg-gradient-to-r from-teal-600 to-indigo-700 text-white rounded-xl text-sm font-bold hover:opacity-90 transition disabled:opacity-50">
            {saving ? "Assigning…" : "Assign"}
          </button>
        </div>
      </div>
    </div>
  );
}

function TasksView() {
  const [view, setView] = useState("mine"); // "mine" | "managed"
  const [tasks, setTasks] = useState([]);
  const [staff, setStaff] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showAssign, setShowAssign] = useState(false);
  const [filter, setFilter] = useState("all");

  // One-time permission probe, independent of which tab is showing and of
  // whether there happen to be zero tasks or zero assignable staff yet.
  useEffect(() => {
    hrFetch("/staff-tasks").then(() => setCanManage(true)).catch(() => setCanManage(false));
    hrFetch("/staff-tasks/assignable-staff").then((res) => setStaff(res.data || [])).catch(() => {});
  }, []);

  const load = useCallback(async (activeView) => {
    setLoading(true);
    try {
      const t = await hrFetch(activeView === "mine" ? "/staff-tasks/mine" : "/staff-tasks");
      setTasks(t.data || []);
    } catch { setTasks([]); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(view); }, [load, view]);

  const updateStatus = async (task, status) => {
    try { await hrFetch(`/staff-tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ status }) }); load(view); }
    catch (e) { window.alert(e.message || "Could not update task."); }
  };

  const remove = async (task) => {
    try { await hrFetch(`/staff-tasks/${task.id}`, { method: "DELETE" }); load(view); }
    catch (e) { window.alert(e.message || "Could not delete task."); }
  };

  const filtered = filter === "all" ? tasks : tasks.filter((t) => t.status === filter);

  return (
    <div className="space-y-5">
      <HRWorkflowGuide tab="tasks" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900">Staff Tasks</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {view === "mine" ? "Tasks assigned to you" : "Tasks you've assigned at your store"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-bold text-slate-600">
            <option value="all">All</option>
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="done">Done</option>
          </select>
          {canManage && (
            <button onClick={() => setShowAssign(true)} className="inline-flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-sm font-bold transition">
              <Plus className="w-4 h-4" /> Assign Task
            </button>
          )}
        </div>
      </div>
      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
        <button onClick={() => setView("mine")}
          className={`px-4 py-1.5 rounded-lg text-xs font-bold transition ${view === "mine" ? "bg-white text-teal-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
          My Tasks
        </button>
        {canManage && (
          <button onClick={() => setView("managed")}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition ${view === "managed" ? "bg-white text-teal-700 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
            Assigned by me
          </button>
        )}
      </div>
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden divide-y divide-slate-50">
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
      {showAssign && <AssignTaskModal staff={staff} onClose={() => setShowAssign(false)} onAssigned={() => { setView("managed"); load("managed"); }} />}
    </div>
  );
}

/* ── Attendance ── */
function AttendanceView() {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selfState, setSelfState] = useState(null);

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hrFetch(`/api/hr/attendance?date=${date}`);
      setRecords(res.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { fetchRecords(); }, [fetchRecords]);

  const doCheckIn = async () => {
    try {
      await hrFetch("/api/hr/attendance/checkin", { method: "POST" });
      setSelfState("Checked in.");
      fetchRecords();
    } catch (err) { setError(err.message); }
  };
  const doCheckOut = async () => {
    try {
      const res = await hrFetch("/api/hr/attendance/checkout", { method: "POST" });
      setSelfState(`Checked out — ${res.hours}h logged.`);
      fetchRecords();
    } catch (err) { setError(err.message); }
  };

  const mark = async (admin_id, status) => {
    try {
      await hrFetch("/api/hr/attendance/manual", { method: "POST", body: JSON.stringify({ admin_id, date, status }) });
      fetchRecords();
    } catch (err) { setError(err.message); }
  };

  return (
    <div className="hr-panel overflow-hidden">
      <ErrorBanner message={error} />
      <div className="p-6 border-b">
        <HRWorkflowGuide tab="attendance" />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-2xl font-semibold">Attendance</h2>
        <div className="flex items-center gap-3">
          <button onClick={doCheckIn} className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-xs font-bold"><LogIn className="w-4 h-4" /> Check in</button>
          <button onClick={doCheckOut} className="flex items-center gap-1.5 bg-slate-600 hover:bg-slate-700 text-white px-3 py-2 rounded-lg text-xs font-bold"><LogOut className="w-4 h-4" /> Check out</button>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          </div>
        </div>
      </div>
      {selfState && <p className="px-6 pt-3 text-xs font-semibold text-emerald-600">{selfState}</p>}
      {loading ? (
        <div className="flex justify-center py-16"><RefreshCw className="w-6 h-6 text-slate-300 animate-spin" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Employee</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Check in</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Check out</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Hours</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Mark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {records.map((r) => (
                <tr key={r._id} className="hover:bg-gray-50">
                  <td className="px-6 py-4 font-medium">{r.employee_name}</td>
                  <td className="px-6 py-4">{r.check_in ? new Date(r.check_in).toLocaleTimeString() : "—"}</td>
                  <td className="px-6 py-4">{r.check_out ? new Date(r.check_out).toLocaleTimeString() : "—"}</td>
                  <td className="px-6 py-4">{r.hours ? `${r.hours}h` : "—"}</td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-1 rounded-full text-xs ${
                      r.status === "Present" ? "bg-green-100 text-green-800" :
                      r.status === "Late" ? "bg-yellow-100 text-yellow-800" :
                      r.status === "Absent" ? "bg-red-100 text-red-800" : "bg-blue-100 text-blue-800"
                    }`}>{r.status}</span>
                  </td>
                  <td className="px-6 py-4">
                    <select onChange={(e) => e.target.value && mark(r.admin_id, e.target.value)} defaultValue="" className="border border-gray-300 rounded px-2 py-1 text-xs">
                      <option value="">Set…</option>
                      <option value="Present">Present</option>
                      <option value="Late">Late</option>
                      <option value="Absent">Absent</option>
                      <option value="On Leave">On Leave</option>
                    </select>
                  </td>
                </tr>
              ))}
              {records.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-10 text-center text-sm text-gray-400">No attendance recorded for this date yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Leaves ── */
function LeavesView() {
  const [leaves, setLeaves] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showRequest, setShowRequest] = useState(false);
  const [form, setForm] = useState({ leave_type: "Sick Leave", start_date: "", end_date: "", reason: "" });
  const [saving, setSaving] = useState(false);

  const fetchLeaves = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hrFetch("/api/hr/leaves");
      setLeaves(res.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchLeaves(); }, [fetchLeaves]);

  const submitRequest = async () => {
    if (!form.start_date || !form.end_date) { setError("Start and end date are required."); return; }
    setSaving(true);
    try {
      await hrFetch("/api/hr/leaves", { method: "POST", body: JSON.stringify(form) });
      setShowRequest(false);
      setForm({ leave_type: "Sick Leave", start_date: "", end_date: "", reason: "" });
      await fetchLeaves();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const review = async (id, action) => {
    try {
      await hrFetch(`/api/hr/leaves/${id}`, { method: "PATCH", body: JSON.stringify({ action }) });
      fetchLeaves();
    } catch (err) { setError(err.message); }
  };

  return (
    <div className="hr-panel overflow-hidden">
      <ErrorBanner message={error} />
      <div className="p-6 border-b">
        <HRWorkflowGuide tab="leaves" />
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-semibold">Leave Requests</h2>
        <button onClick={() => setShowRequest(true)} className="bg-blue-500 text-white px-4 py-2 rounded-lg hover:bg-blue-600 flex items-center space-x-2 text-sm font-bold">
          <Plus className="w-4 h-4" /><span>Request Leave</span>
        </button>
        </div>
      </div>

      {showRequest && (
        <div className="p-6 border-b bg-slate-50 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <select value={form.leave_type} onChange={(e) => setForm((f) => ({ ...f, leave_type: e.target.value }))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm">
              {["Sick Leave", "Vacation", "Personal Leave", "Maternity Leave", "Paternity Leave", "Unpaid Leave"].map((t) => <option key={t}>{t}</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={form.start_date} onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))} className="border border-gray-300 rounded-lg px-2 py-2 text-sm" />
              <input type="date" value={form.end_date} onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))} className="border border-gray-300 rounded-lg px-2 py-2 text-sm" />
            </div>
          </div>
          <textarea placeholder="Reason" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} rows={2} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          <div className="flex gap-2">
            <button onClick={submitRequest} disabled={saving} className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-bold disabled:opacity-60">{saving ? "Submitting…" : "Submit"}</button>
            <button onClick={() => setShowRequest(false)} className="border border-gray-300 px-4 py-2 rounded-lg text-sm font-bold">Cancel</button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16"><RefreshCw className="w-6 h-6 text-slate-300 animate-spin" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Employee</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Type</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Dates</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Days</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {leaves.map((l) => (
                <tr key={l._id} className="hover:bg-gray-50">
                  <td className="px-6 py-4 font-medium">{l.employee_name}</td>
                  <td className="px-6 py-4">{l.leave_type}</td>
                  <td className="px-6 py-4">{l.start_date} → {l.end_date}</td>
                  <td className="px-6 py-4">{l.days}</td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-1 rounded-full text-xs ${
                      l.status === "Approved" ? "bg-green-100 text-green-800" :
                      l.status === "Rejected" ? "bg-red-100 text-red-800" : "bg-yellow-100 text-yellow-800"
                    }`}>{l.status}</span>
                  </td>
                  <td className="px-6 py-4">
                    {l.status === "Pending" && (
                      <div className="flex gap-2">
                        <button onClick={() => review(l._id, "approve")} className="text-emerald-600 hover:text-emerald-800"><Check className="w-4 h-4" /></button>
                        <button onClick={() => review(l._id, "reject")} className="text-rose-600 hover:text-rose-800"><X className="w-4 h-4" /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {leaves.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-10 text-center text-sm text-gray-400">No leave requests yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Salary ── */
function SalaryView() {
  const [employees, setEmployees] = useState([]);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ admin_id: "", month: new Date().toISOString().slice(0, 7), basic_salary: "", allowances: "", deductions: "" });
  const [saving, setSaving] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [empRes, salRes] = await Promise.all([hrFetch("/api/hr/employees"), hrFetch("/api/hr/salary")]);
      setEmployees(empRes.data || []);
      setRecords(salRes.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const save = async () => {
    if (!form.admin_id || !form.month) { setError("Employee and month are required."); return; }
    setSaving(true);
    try {
      await hrFetch("/api/hr/salary", {
        method: "POST",
        body: JSON.stringify({
          admin_id: form.admin_id, month: form.month,
          basic_salary: Number(form.basic_salary) || 0,
          allowances: Number(form.allowances) || 0,
          deductions: Number(form.deductions) || 0,
        }),
      });
      setForm((f) => ({ ...f, basic_salary: "", allowances: "", deductions: "" }));
      await fetchAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="hr-panel overflow-hidden">
      <ErrorBanner message={error} />
      <div className="p-6 border-b space-y-3">
        <HRWorkflowGuide tab="salary" />
        <h2 className="text-2xl font-semibold">Salary Records</h2>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <select value={form.admin_id} onChange={(e) => setForm((f) => ({ ...f, admin_id: e.target.value }))} className="border border-gray-300 rounded-lg px-2 py-2 text-sm col-span-2">
            <option value="">Select employee</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <input type="month" value={form.month} onChange={(e) => setForm((f) => ({ ...f, month: e.target.value }))} className="border border-gray-300 rounded-lg px-2 py-2 text-sm" />
          <input type="number" placeholder="Basic" value={form.basic_salary} onChange={(e) => setForm((f) => ({ ...f, basic_salary: e.target.value }))} className="border border-gray-300 rounded-lg px-2 py-2 text-sm" />
          <input type="number" placeholder="Allowances" value={form.allowances} onChange={(e) => setForm((f) => ({ ...f, allowances: e.target.value }))} className="border border-gray-300 rounded-lg px-2 py-2 text-sm" />
        </div>
        <div className="flex gap-2 items-center">
          <input type="number" placeholder="Deductions" value={form.deductions} onChange={(e) => setForm((f) => ({ ...f, deductions: e.target.value }))} className="border border-gray-300 rounded-lg px-2 py-2 text-sm w-40" />
          <button onClick={save} disabled={saving} className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-bold disabled:opacity-60">{saving ? "Saving…" : "Save record"}</button>
        </div>
      </div>
      {loading ? (
        <div className="flex justify-center py-16"><RefreshCw className="w-6 h-6 text-slate-300 animate-spin" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Employee</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Month</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Basic</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Allowances</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Deductions</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Net</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {records.map((r) => (
                <tr key={r._id} className="hover:bg-gray-50">
                  <td className="px-6 py-4 font-medium">{r.employee_name}</td>
                  <td className="px-6 py-4">{r.month}</td>
                  <td className="px-6 py-4">₹{r.basic_salary?.toLocaleString("en-IN")}</td>
                  <td className="px-6 py-4 text-green-600">₹{r.allowances?.toLocaleString("en-IN")}</td>
                  <td className="px-6 py-4 text-red-600">₹{r.deductions?.toLocaleString("en-IN")}</td>
                  <td className="px-6 py-4 font-semibold">₹{r.net_salary?.toLocaleString("en-IN")}</td>
                </tr>
              ))}
              {records.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-10 text-center text-sm text-gray-400">No salary records yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Holidays ── */
function HolidaysView({ canManageHolidays }) {
  const [holidays, setHolidays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: "", date: "", type: "Company Holiday", description: "" });

  const fetchHolidays = useCallback(async () => {
    setLoading(true);
    try {
      const res = await hrFetch("/api/hr/holidays");
      setHolidays(res.data || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchHolidays(); }, [fetchHolidays]);

  const add = async () => {
    if (!form.name || !form.date) { setError("Name and date are required."); return; }
    try {
      await hrFetch("/api/hr/holidays", { method: "POST", body: JSON.stringify(form) });
      setShowAdd(false);
      setForm({ name: "", date: "", type: "Company Holiday", description: "" });
      await fetchHolidays();
    } catch (err) { setError(err.message); }
  };

  const remove = async (id) => {
    try {
      await hrFetch(`/api/hr/holidays/${id}`, { method: "DELETE" });
      fetchHolidays();
    } catch (err) { setError(err.message); }
  };

  return (
    <div className="space-y-6">
      <ErrorBanner message={error} />
      <HRWorkflowGuide tab="holidays" />
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-semibold">Holiday Calendar</h2>
        {canManageHolidays ? (
          <button onClick={() => setShowAdd(true)} className="bg-blue-500 text-white px-4 py-2 rounded-lg hover:bg-blue-600 flex items-center space-x-2 text-sm font-bold">
            <Plus className="w-4 h-4" /><span>Add Holiday</span>
          </button>
        ) : <p className="text-sm text-slate-500">Company holidays are managed by HQ HR.</p>}
      </div>
      {showAdd && (
        <div className="bg-white border rounded-lg p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input placeholder="Holiday name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            <input type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
          </div>
          <select value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} className="border border-gray-300 rounded-lg px-3 py-2 text-sm w-full">
            {["Federal Holiday", "National Holiday", "Company Holiday", "Optional Holiday"].map((t) => <option key={t}>{t}</option>)}
          </select>
          <div className="flex gap-2">
            <button onClick={add} className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-bold">Save</button>
            <button onClick={() => setShowAdd(false)} className="border border-gray-300 px-4 py-2 rounded-lg text-sm font-bold">Cancel</button>
          </div>
        </div>
      )}
      {loading ? (
        <div className="flex justify-center py-16"><RefreshCw className="w-6 h-6 text-slate-300 animate-spin" /></div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {holidays.map((h) => (
            <div key={h._id} className="bg-white border rounded-lg p-4 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="bg-blue-100 p-2 rounded-full"><Plane className="w-5 h-5 text-blue-600" /></div>
                <div>
                  <h3 className="font-semibold">{h.name}</h3>
                  <p className="text-sm text-gray-600">{h.date}</p>
                  <p className="text-xs text-gray-500">{h.type}</p>
                </div>
              </div>
              {canManageHolidays && <button onClick={() => remove(h._id)} className="text-rose-500 hover:text-rose-700"><X className="w-4 h-4" /></button>}
            </div>
          ))}
          {holidays.length === 0 && <p className="text-sm text-gray-400 col-span-full text-center py-8">No holidays added yet.</p>}
        </div>
      )}
    </div>
  );
}

export default function HR() {
  const isStaffLogin = localStorage.getItem("auth_kind") === "staff";
  const staffHrTabs = isStaffLogin ? getStaffHrTabs() : [];
  // Empty staffHrTabs means "every tab" (unnarrowed) -- same convention as
  // InventoryManagement.jsx's hasInventoryTab.
  const hasHrTab = (tabId) => !isStaffLogin || staffHrTabs.length === 0 || staffHrTabs.includes(tabId);

  const [activeSection, setActiveSection] = useState(() => {
    // A narrowed staff login that doesn't have "dashboard" would otherwise
    // land on it and immediately see the "not available" page -- start them
    // on the first tab they actually have instead.
    if (staffHrTabs.length > 0 && !staffHrTabs.includes("dashboard")) {
      return staffHrTabs[0];
    }
    return "dashboard";
  });
  const canManageHolidays = getAdminScope() === "hq";
  const isStoreWorkspace = !canManageHolidays;
  const workspaceName = isStoreWorkspace ? (getStoreName() || "Store workspace") : "Head office workspace";
  const adminName = getAdminName() || "HR Administrator";
  const activeLabel = activeSection === "settings" ? "Settings" : (MENU.find((item) => item.id === activeSection)?.label || "Overview");
  const handleLogout = () => logoutOrReturnToDepartmentSelector();

  const renderContent = () => {
    switch (activeSection) {
      case "dashboard": return hasHrTab("dashboard") ? <DashboardView /> : <StaffNoAccess label="Overview" />;
      case "employees": return hasHrTab("employees") ? <EmployeesView /> : <StaffNoAccess label="People" />;
      case "floor-staff": return hasHrTab("floor-staff") ? <FloorStaffView /> : <StaffNoAccess label="Floor Staff" />;
      case "tasks": return hasHrTab("tasks") ? <TasksView /> : <StaffNoAccess label="Tasks" />;
      case "attendance": return hasHrTab("attendance") ? <AttendanceView /> : <StaffNoAccess label="Attendance" />;
      case "leaves": return hasHrTab("leaves") ? <LeavesView /> : <StaffNoAccess label="Leave Centre" />;
      case "salary": return hasHrTab("salary") ? <SalaryView /> : <StaffNoAccess label="Payroll" />;
      case "holidays": return hasHrTab("holidays") ? <HolidaysView canManageHolidays={canManageHolidays} /> : <StaffNoAccess label="Holiday Calendar" />;
      case "settings": return <AdminSettings departmentMode />;
      default: return <DashboardView />;
    }
  };

  return (
    <div className="hr-workspace flex">
      <style>{HR_UI_STYLES}</style>
      <aside className="hr-sidebar sticky top-0 flex h-screen shrink-0 flex-col p-4 text-white">
        <div className="hr-brand rounded-2xl p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-teal-300 to-cyan-500 text-lg font-black text-slate-950 shadow-lg shadow-teal-950/20">HR</div>
            <div className="hr-brand-copy min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[.18em] text-teal-200">RMS workforce</p>
              <h1 className="truncate text-lg font-bold">People Operations</h1>
            </div>
          </div>
          <div className="hr-sidebar-note mt-4 rounded-xl border border-white/10 bg-slate-950/20 px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-[.16em] text-slate-300">Signed in as</p>
            <p className="mt-1 truncate text-sm font-semibold">{adminName}</p>
            <p className="mt-0.5 truncate text-xs text-teal-100/75">{workspaceName}</p>
          </div>
        </div>

        <nav className="mt-6 flex-1 space-y-1.5 overflow-y-auto pr-1">
          <p className="hr-sidebar-note px-3 pb-2 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">Workspace</p>
          {MENU.filter(({ id }) => hasHrTab(id)).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveSection(id)}
              className={`hr-nav-item flex w-full items-center rounded-xl px-3.5 py-3 text-left text-sm font-semibold transition-all ${activeSection === id ? "hr-nav-item-active" : ""}`}
            >
              <Icon className="mr-3 h-[18px] w-[18px] shrink-0" />
              <span className="hr-nav-label">{label}</span>
            </button>
          ))}
        </nav>

        <div className="mt-4 border-t border-white/10 pt-4">
          <button onClick={handleLogout} className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-3 text-sm font-bold text-slate-100 transition hover:bg-rose-500/20 hover:text-white">
            <LogOut className="h-4 w-4" /> <span className="hr-nav-label">Log out</span>
          </button>
        </div>
      </aside>

      <main className="hr-content min-h-screen flex-1">
        <header className="hr-header sticky top-0 z-10 flex min-h-[92px] items-center justify-between gap-5 px-6 py-4 lg:px-9">
          <div>
            <div className="mb-1 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.16em] text-teal-700">
              <span>Human resources</span><span className="h-1 w-1 rounded-full bg-teal-500" /><span>{isStoreWorkspace ? "Store scoped" : "HQ oversight"}</span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">{activeLabel}</h2>
            <p className="mt-0.5 text-sm text-slate-500">{isStoreWorkspace ? `People operations for ${workspaceName}.` : "Manage people, attendance, leave and payroll across your organisation."}</p>
          </div>
          <div className="flex items-center gap-3">
            <InternalNotificationBell />
            <InternalChatPanel />
            <button
              type="button"
              onClick={() => setActiveSection("settings")}
              title="Settings"
              aria-label="Open Settings"
              className={`grid h-10 w-10 place-items-center rounded-xl border transition ${activeSection === "settings" ? "border-teal-300 bg-teal-50 text-teal-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
            >
              <Settings className="h-5 w-5" />
            </button>
            <div className="hidden rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-right shadow-sm sm:block">
              <p className="text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Access level</p>
              <p className="mt-0.5 text-sm font-bold text-slate-700">{isStoreWorkspace ? "Store HR" : "HQ HR"}</p>
            </div>
          </div>
        </header>
        <div className="mx-auto w-full max-w-[1540px] p-5 sm:p-7 lg:p-9">{renderContent()}</div>
      </main>
    </div>
  );
}