import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft, ArrowUpRight, BarChart3, BookOpen, Building2, ChevronRight,
  CircleDollarSign, ClipboardList, FilePlus2, Landmark, LayoutDashboard,
  Loader2, LogOut, ReceiptText, RefreshCw, Scale, Settings, WalletCards, X,
} from "lucide-react";
import { apiUrl } from "../../config/api.js";
import { logoutOrReturnToDepartmentSelector } from "../../utils/authRedirect";
import FinancePaymentReconciliation from "./FinancePaymentReconciliation.jsx";
import FinanceCreditorAccounts from "./FinanceCreditorAccounts.jsx";
import FinanceCashBankOpenings from "./FinanceCashBankOpenings.jsx";
import FinanceOpeningBalances from "./FinanceOpeningBalances.jsx";
import FinanceInvoiceLinks from "./FinanceInvoiceLinks.jsx";
import FinanceBalancedVouchers from "./FinanceBalancedVouchers.jsx";
import FinanceMasters from "./FinanceMasters.jsx";
import FinanceVendorLedger from "./FinanceVendorLedger.jsx";
import InternalNotificationBell from "../InternalNotificationBell.jsx";
import InternalChatPanel from "../InternalChatPanel.jsx";
import AdminSettings from "../Admin/AdminSettings.jsx";

const today = () => new Date().toISOString().slice(0, 10);
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const getToken = () => localStorage.getItem("admin_token") || localStorage.getItem("access_token") || localStorage.getItem("token") || "";

const navItems = [
  { id: "dashboard", label: "Finance dashboard", icon: LayoutDashboard },
  { id: "payables", label: "Accounts payable", icon: ArrowUpRight },
  { id: "receivables", label: "Accounts receivable", icon: ArrowDownLeft },
  { id: "vendorMaster", label: "Vendor master", icon: Building2 },
  { id: "accountMaster", label: "Cash & bank accounts", icon: Landmark },
  { id: "balancedVouchers", label: "Journal & contra", icon: BookOpen },
  { id: "invoiceVendorLinks", label: "Link payable vendors", icon: Building2 },
  { id: "cashBankOpening", label: "Cash & bank openings", icon: Landmark },
  { id: "vendorOpening", label: "Vendor opening balances", icon: Scale },
  { id: "creditorAccounts", label: "Vendor creditor accounts", icon: Building2 },
  { id: "paymentReconciliation", label: "Payment reconciliation", icon: Scale },
  { id: "vendorLedger", label: "Vendor ledger", icon: Building2 },
  { id: "vouchers", label: "Vouchers & notes", icon: BookOpen },
  { id: "aging", label: "Outstanding aging", icon: Scale },
  { id: "reports", label: "GST & reports", icon: BarChart3 },
];

// Every id a Finance staff login's permissions array can hold to narrow
// which tabs it sees -- see StaffLoginsPanel.jsx's
// DEPARTMENT_TAB_PERMISSIONS.Finance. "settings" is never gated, same
// convention as every other department.
const FINANCE_TAB_IDS = navItems.map((item) => item.id);

function getStaffFinanceTabs() {
  if (localStorage.getItem("auth_kind") !== "staff") return [];
  try {
    const cached = JSON.parse(localStorage.getItem("admin_login_data") || "{}");
    const perms = Array.isArray(cached.permissions) ? cached.permissions : [];
    return perms.filter((p) => FINANCE_TAB_IDS.includes(p));
  } catch {
    return [];
  }
}

function StaffNoAccess({ label }) {
  return <div className="m-6 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
    <p className="font-black text-slate-800">Not available on this login</p>
    <p className="mt-1 text-sm text-slate-500">This staff login doesn't have access to {label}. Ask your admin to grant it under Staff Logins.</p>
  </div>;
}

const typeLabels = {
  payment: "Payment voucher", receipt: "Receipt voucher", contra: "Contra voucher",
  journal: "Journal voucher", debit_note: "Debit note", credit_note: "Credit note",
};

function Card({ label, value, icon: Icon, tone = "indigo", hint }) {
  const tones = {
    indigo: "bg-indigo-50 text-indigo-700 ring-indigo-100",
    emerald: "bg-emerald-50 text-emerald-700 ring-emerald-100",
    amber: "bg-amber-50 text-amber-700 ring-amber-100",
    rose: "bg-rose-50 text-rose-700 ring-rose-100",
    sky: "bg-sky-50 text-sky-700 ring-sky-100",
  };
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-wider text-slate-500">{label}</p><p className="mt-2 text-2xl font-black tracking-tight text-slate-900">{value}</p></div>
      <span className={`grid h-10 w-10 place-items-center rounded-xl ring-1 ${tones[tone]}`}><Icon size={19} /></span>
    </div>
    {hint && <p className="mt-2 text-xs font-medium text-slate-500">{hint}</p>}
  </div>;
}

function Status({ children, tone = "slate" }) {
  const tones = { slate: "bg-slate-100 text-slate-600", emerald: "bg-emerald-100 text-emerald-700", amber: "bg-amber-100 text-amber-700", rose: "bg-rose-100 text-rose-700", indigo: "bg-indigo-100 text-indigo-700" };
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${tones[tone]}`}>{children}</span>;
}

function Empty({ children }) { return <div className="grid min-h-48 place-items-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-5 text-center text-sm font-medium text-slate-500">{children}</div>; }

function Modal({ title, children, onClose }) {
  return <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/45 p-4 backdrop-blur-sm">
    <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white shadow-2xl">
      <div className="sticky top-0 flex items-center justify-between border-b border-slate-100 bg-white px-6 py-4"><h2 className="text-lg font-black text-slate-900">{title}</h2><button onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={20} /></button></div>
      <div className="p-6">{children}</div>
    </div>
  </div>;
}

function VoucherForm({ defaults = {}, onClose, onSaved }) {
  const [form, setForm] = useState({ voucher_type: "journal", voucher_date: today(), amount: "", account: "", counterparty: "", payment_mode: "Cash", reference_no: "", remarks: "", category: "adjustment", linked_invoice_id: "", linked_sale_id: "", ...defaults });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const update = (key, value) => setForm((old) => ({ ...old, [key]: value }));
  const save = async (event) => {
    event.preventDefault(); setSaving(true); setError("");
    try {
      const response = await fetch(apiUrl("/api/finance/vouchers"), { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` }, body: JSON.stringify({ ...form, amount: Number(form.amount) }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.detail || "Could not post voucher");
      onSaved(body.voucher); onClose();
    } catch (err) { setError(err.message || "Could not post voucher"); } finally { setSaving(false); }
  };
  const field = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";
  return <form onSubmit={save} className="space-y-4">
    {error && <div className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</div>}
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-bold text-slate-700">Voucher type<select value={form.voucher_type} onChange={(e) => update("voucher_type", e.target.value)} className={field}>{Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="text-sm font-bold text-slate-700">Date<input type="date" value={form.voucher_date} onChange={(e) => update("voucher_date", e.target.value)} className={field} required /></label>
      <label className="text-sm font-bold text-slate-700">Amount<input type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => update("amount", e.target.value)} className={field} required /></label>
      <label className="text-sm font-bold text-slate-700">Payment mode<select value={form.payment_mode} onChange={(e) => update("payment_mode", e.target.value)} className={field}>{["Cash", "UPI", "NEFT", "RTGS", "Cheque", "DD", "Card", "Other"].map((item) => <option key={item}>{item}</option>)}</select></label>
      <label className="text-sm font-bold text-slate-700">Ledger / account<input value={form.account} onChange={(e) => update("account", e.target.value)} className={field} placeholder="e.g. Rent expense" required /></label>
      <label className="text-sm font-bold text-slate-700">Counterparty<input value={form.counterparty} onChange={(e) => update("counterparty", e.target.value)} className={field} placeholder="Vendor, customer, bank…" /></label>
      <label className="text-sm font-bold text-slate-700">Category<select value={form.category} onChange={(e) => update("category", e.target.value)} className={field}>{["adjustment", "expense", "income", "transfer", "accounts_payable", "accounts_receivable"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}</select></label>
      <label className="text-sm font-bold text-slate-700">Reference number<input value={form.reference_no} onChange={(e) => update("reference_no", e.target.value)} className={field} placeholder="UTR, cheque, note no." /></label>
      {form.voucher_type === "receipt" && <label className="text-sm font-bold text-slate-700 sm:col-span-2">Linked POS sale ID (optional)<input value={form.linked_sale_id} onChange={(e) => update("linked_sale_id", e.target.value)} className={field} placeholder="Use the sale ID from the receivable record to reduce that balance" /></label>}
    </div>
    <label className="block text-sm font-bold text-slate-700">Narration<textarea value={form.remarks} onChange={(e) => update("remarks", e.target.value)} className={field} rows="3" placeholder="Reason and supporting details" /></label>
    <div className="flex justify-end gap-3 pt-2"><button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600">Cancel</button><button disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">{saving && <Loader2 size={16} className="animate-spin" />}Post voucher</button></div>
  </form>;
}

function PaymentForm({ invoice, onClose, onSaved }) {
  const [form, setForm] = useState({ amount: invoice.balance_due, paymentDate: today(), paymentMode: "NEFT", referenceNo: "", bankName: "", remarks: "", accountNo: "", ifscCode: "", chequeNo: "", chequeDate: "", upiId: "", ddNo: "", isAdvance: false, scheduleId: "" });
  const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const save = async (event) => { event.preventDefault(); setSaving(true); setError(""); try {
    const response = await fetch(apiUrl(`/purchase-invoices/${invoice.id}/pay`), { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}` }, body: JSON.stringify({ ...form, amount: Number(form.amount) }) });
    const body = await response.json(); if (!response.ok) throw new Error(body.detail || "Payment could not be recorded"); onSaved(); onClose();
  } catch (err) { setError(err.message || "Payment could not be recorded"); } finally { setSaving(false); } };
  const field = "mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";
  return <form onSubmit={save} className="space-y-4"><div className="rounded-2xl bg-indigo-50 p-4"><p className="font-black text-indigo-950">{invoice.invoice_no}</p><p className="mt-1 text-sm text-indigo-700">{invoice.vendor} · Balance due {money(invoice.balance_due)}</p>{invoice.finance_vendor_code && <p className="mt-1 text-sm text-indigo-700">Finance vendor: {invoice.finance_vendor_code} - {invoice.finance_vendor_name}</p>}</div>{error && <div className="rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</div>}<div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-bold text-slate-700">Amount<input type="number" min="0.01" max={invoice.balance_due} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={field} required /></label><label className="text-sm font-bold text-slate-700">Payment date<input type="date" value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} className={field} required /></label><label className="text-sm font-bold text-slate-700">Mode<select value={form.paymentMode} onChange={(e) => setForm({ ...form, paymentMode: e.target.value })} className={field}>{["NEFT", "RTGS", "UPI", "Cheque", "Cash", "DD", "Other"].map((item) => <option key={item}>{item}</option>)}</select></label><label className="text-sm font-bold text-slate-700">Reference / UTR<input value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} className={field} /></label></div><label className="block text-sm font-bold text-slate-700">Narration<textarea value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} className={field} rows="3" /></label><div className="flex justify-end gap-3"><button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600">Cancel</button><button disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60">{saving && <Loader2 size={16} className="animate-spin" />}Record payment</button></div></form>;
}

export default function FinanceWorkspace() {
  const isStaffLogin = localStorage.getItem("auth_kind") === "staff";
  const staffFinanceTabs = isStaffLogin ? getStaffFinanceTabs() : [];
  // Empty staffFinanceTabs means "every tab" (unnarrowed) -- same
  // convention as InventoryManagement.jsx's hasInventoryTab.
  const hasFinanceTab = (tabId) => !isStaffLogin || staffFinanceTabs.length === 0 || staffFinanceTabs.includes(tabId);

  const [active, setActive] = useState(() => {
    // A narrowed staff login that doesn't have "dashboard" would otherwise
    // land on it and immediately see the "not available" page -- start them
    // on the first tab they actually have instead.
    if (staffFinanceTabs.length > 0 && !staffFinanceTabs.includes("dashboard")) {
      return staffFinanceTabs[0];
    }
    return "dashboard";
  }); const [data, setData] = useState({}); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [voucherModal, setVoucherModal] = useState(false); const [voucherDefaults, setVoucherDefaults] = useState({}); const [paymentInvoice, setPaymentInvoice] = useState(null);
  const openVoucher = (defaults = {}) => { setVoucherDefaults(defaults); setVoucherModal(true); };
  const load = useCallback(async () => { setLoading(true); setError(""); try {
    const headers = { Authorization: `Bearer ${getToken()}` };
    const endpoints = ["dashboard", "payables", "receivables", "vouchers", "aging", "reports"];
    const responses = await Promise.all(endpoints.map((end) => fetch(apiUrl(`/api/finance/${end}`), { headers })));
    const bodies = await Promise.all(responses.map(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body.detail || "Finance data could not be loaded"); return body; }));
    setData(Object.fromEntries(endpoints.map((key, index) => [key, bodies[index]])));
  } catch (err) { setError(err.message || "Finance data could not be loaded"); } finally { setLoading(false); } }, []);
  useEffect(() => { load(); }, [load]);
  const summary = data.dashboard?.summary || {}; const activeLabel = active === "settings" ? "Settings" : (navItems.find((item) => item.id === active)?.label || "Finance");
  const currentRows = useMemo(() => data.vouchers?.rows || [], [data.vouchers]);
  const content = () => {
    if (active === "settings") return <AdminSettings departmentMode />;
    if (!hasFinanceTab(active)) return <StaffNoAccess label={navItems.find((item) => item.id === active)?.label || "this tab"} />;
    if (active === "vendorMaster") return <FinanceMasters mode="vendors" />;
    if (active === "accountMaster") return <FinanceMasters mode="accounts" />;
    if (active === "balancedVouchers") return <FinanceBalancedVouchers />;
    if (active === "invoiceVendorLinks") return <FinanceInvoiceLinks onPay={setPaymentInvoice} refresh={data.payables} />;
    if (active === "cashBankOpening") return <FinanceCashBankOpenings />;
    if (active === "vendorOpening") return <FinanceOpeningBalances />;
    if (active === "creditorAccounts") return <FinanceCreditorAccounts />;
    if (active === "paymentReconciliation") return <FinancePaymentReconciliation />;
    if (active === "vendorLedger") return <FinanceVendorLedger />;
    if (loading) return <div className="grid min-h-[440px] place-items-center"><div className="flex items-center gap-2 text-sm font-bold text-slate-500"><Loader2 className="animate-spin" size={19} />Loading tenant finance data…</div></div>;
    if (error) return <div className="m-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center"><p className="font-black text-rose-800">Finance workspace could not load</p><p className="mt-1 text-sm text-rose-700">{error}</p><button onClick={load} className="mt-4 rounded-xl bg-rose-700 px-4 py-2 text-sm font-bold text-white">Try again</button></div>;
    if (active === "dashboard") return <div className="space-y-6"><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Card label="Accounts payable" value={money(summary.accounts_payable)} icon={WalletCards} tone="rose" hint={`${money(summary.overdue_payable)} overdue`} /><Card label="Accounts receivable" value={money(summary.accounts_receivable)} icon={ArrowDownLeft} tone="emerald" hint="Credit customer balances" /><Card label="Sales revenue" value={money(summary.revenue)} icon={CircleDollarSign} tone="indigo" hint="POS sales plus manual income" /><Card label="Estimated margin" value={money(summary.estimated_margin)} icon={BarChart3} tone="sky" hint="Revenue less purchases and expenses" /></div><div className="grid gap-4 lg:grid-cols-3"><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2"><div className="flex items-center justify-between"><div><h2 className="font-black text-slate-900">Finance control centre</h2><p className="mt-1 text-sm text-slate-500">Operational data is linked, not duplicated.</p></div><button onClick={() => openVoucher()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-bold text-white"><FilePlus2 size={16} />New voucher</button></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">GST output</p><p className="mt-1 text-lg font-black">{money(summary.gst_output)}</p></div><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">GST input</p><p className="mt-1 text-lg font-black">{money(summary.gst_input)}</p></div><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Net GST</p><p className="mt-1 text-lg font-black">{money(summary.gst_net)}</p></div></div></section><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-black text-slate-900">What is connected</h2><ul className="mt-4 space-y-3 text-sm text-slate-600"><li>• AP reads purchase invoices and payments.</li><li>• AR reads credit POS bills and receipts.</li><li>• GRC, GRN and stock remain unchanged.</li></ul></section></div><section className="rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="border-b border-slate-100 p-5"><h2 className="font-black text-slate-900">Recent vouchers</h2></div><div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Voucher</th><th className="px-5 py-3">Type</th><th className="px-5 py-3">Account</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Date</th></tr></thead><tbody>{(data.dashboard?.recent_vouchers || []).map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-5 py-3 font-bold">{row.voucher_no}</td><td className="px-5 py-3"><Status tone="indigo">{typeLabels[row.voucher_type] || row.voucher_type}</Status></td><td className="px-5 py-3">{row.account}</td><td className="px-5 py-3 font-bold">{money(row.amount)}</td><td className="px-5 py-3 text-slate-500">{row.voucher_date}</td></tr>)}</tbody></table>{!(data.dashboard?.recent_vouchers || []).length && <Empty>No vouchers have been posted yet.</Empty>}</div></section></div>;
    if (active === "payables") return <section className="rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5"><div><h2 className="font-black text-slate-900">Accounts payable</h2><p className="mt-1 text-sm text-slate-500">Approved purchase-invoice balances. Recording payment also updates the vendor invoice.</p></div><Status tone="rose">Total {money(data.payables?.total_due)}</Status></div><div className="overflow-x-auto"><table className="w-full min-w-[940px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Invoice</th><th className="px-5 py-3">Vendor</th><th className="px-5 py-3">Due date</th><th className="px-5 py-3">Balance</th><th className="px-5 py-3">Status</th><th className="px-5 py-3"></th></tr></thead><tbody>{(data.payables?.rows || []).map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-5 py-3"><p className="font-bold">{row.invoice_no}</p><p className="text-xs text-slate-500">PO {row.po_no} · GRN {row.grn_no}</p></td><td className="px-5 py-3">{row.vendor}</td><td className="px-5 py-3">{row.due_date || "Not set"}{row.days_overdue > 0 && <p className="text-xs font-bold text-rose-600">{row.days_overdue} days overdue</p>}</td><td className="px-5 py-3 font-black">{money(row.balance_due)}</td><td className="px-5 py-3"><Status tone={row.days_overdue > 0 ? "rose" : "amber"}>{row.payment_status}</Status></td><td className="px-5 py-3"><button onClick={() => setPaymentInvoice(row)} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Pay</button></td></tr>)}</tbody></table>{!(data.payables?.rows || []).length && <Empty>There are no unpaid purchase invoices for this tenant.</Empty>}</div></section>;
    if (active === "receivables") return <section className="rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5"><div><h2 className="font-black text-slate-900">Accounts receivable</h2><p className="mt-1 text-sm text-slate-500">Only POS bills made with Credit, Udhar or Invoice are receivables.</p></div><button onClick={() => openVoucher({ voucher_type: "receipt", account: "Accounts Receivable", category: "accounts_receivable" })} className="rounded-xl bg-indigo-600 px-3 py-2 text-sm font-bold text-white">Record receipt</button></div><div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Bill</th><th className="px-5 py-3">Customer</th><th className="px-5 py-3">Date</th><th className="px-5 py-3">Received</th><th className="px-5 py-3">Due</th></tr></thead><tbody>{(data.receivables?.rows || []).map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-5 py-3 font-bold">{row.invoice_no}</td><td className="px-5 py-3">{row.customer}<p className="text-xs text-slate-500">{row.mobile}</p></td><td className="px-5 py-3">{row.sale_date}</td><td className="px-5 py-3">{money(row.received_amount)}</td><td className="px-5 py-3 font-black">{money(row.balance_due)}</td></tr>)}</tbody></table>{!(data.receivables?.rows || []).length && <Empty>{data.receivables?.note || "No credit receivables yet."}</Empty>}</div></section>;
    if (active === "vouchers") return <section className="rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center justify-between border-b border-slate-100 p-5"><div><h2 className="font-black text-slate-900">Vouchers & adjustment notes</h2><p className="mt-1 text-sm text-slate-500">Post cash/bank transfers, journals, expenses, receipts and debit or credit notes.</p></div><button onClick={() => openVoucher()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-bold text-white"><FilePlus2 size={16} />New voucher</button></div><div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Voucher</th><th className="px-5 py-3">Type</th><th className="px-5 py-3">Account / party</th><th className="px-5 py-3">Reference</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Date</th></tr></thead><tbody>{currentRows.map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-5 py-3 font-bold">{row.voucher_no}</td><td className="px-5 py-3"><Status tone="indigo">{typeLabels[row.voucher_type] || row.voucher_type}</Status></td><td className="px-5 py-3">{row.account}<p className="text-xs text-slate-500">{row.counterparty}</p></td><td className="px-5 py-3 text-slate-500">{row.reference_no || "—"}</td><td className="px-5 py-3 font-black">{money(row.amount)}</td><td className="px-5 py-3">{row.voucher_date}</td></tr>)}</tbody></table>{!currentRows.length && <Empty>Post your first finance voucher to begin the audit trail.</Empty>}</div></section>;
    if (active === "aging") return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-black text-slate-900">Accounts payable aging</h2><p className="mt-1 text-sm text-slate-500">System-calculated from open purchase-invoice balances and due dates.</p><div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">{Object.entries(data.aging?.buckets || {}).map(([label, value], index) => <Card key={label} label={label === "current" ? "Not overdue" : `${label} days`} value={money(value)} icon={ClipboardList} tone={["indigo", "amber", "amber", "rose", "rose"][index]} />)}</div></section>;
    return <div className="space-y-5"><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Card label="Revenue" value={money(summary.revenue)} icon={CircleDollarSign} tone="emerald" /><Card label="Purchases" value={money(summary.purchase_total)} icon={ReceiptText} tone="amber" /><Card label="Manual expenses" value={money(summary.expense_total)} icon={WalletCards} tone="rose" /><Card label="Net GST" value={money(summary.gst_net)} icon={Landmark} tone="indigo" /></div><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-black text-slate-900">Voucher totals — last 30 days</h2><div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{(data.reports?.voucher_totals_30_days || []).map((row) => <div key={row.type} className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">{typeLabels[row.type] || row.type}</p><p className="mt-1 text-xl font-black">{money(row.amount)}</p></div>)}</div>{!(data.reports?.voucher_totals_30_days || []).length && <Empty>No finance vouchers in the last 30 days.</Empty>}</section><section className="rounded-2xl border border-indigo-100 bg-indigo-50 p-5"><h2 className="font-black text-indigo-950">Data boundaries</h2><ul className="mt-3 space-y-2 text-sm text-indigo-900">{Object.values(data.reports?.rules || {}).map((item) => <li key={item}>• {item}</li>)}</ul></section></div>;
  };
  return <div className="min-h-screen bg-slate-100 p-3 text-slate-900 lg:p-5"><div className="mx-auto flex min-h-[calc(100vh-2.5rem)] max-w-[1680px] overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-300/30"><aside className="hidden w-72 shrink-0 flex-col bg-slate-950 p-4 text-slate-100 lg:flex"><div className="rounded-2xl border border-white/10 bg-gradient-to-br from-indigo-600 to-violet-700 p-4"><div className="flex items-center gap-2 text-lg font-black"><Landmark size={21} />RMS Finance</div><p className="mt-1 text-sm text-indigo-100">Retailer finance department</p></div><nav className="mt-6 space-y-2">{navItems.filter((item) => hasFinanceTab(item.id)).map((item) => { const Icon = item.icon; const selected = item.id === active; return <button key={item.id} onClick={() => setActive(item.id)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-bold transition ${selected ? "bg-indigo-500 text-white shadow-lg shadow-indigo-500/25" : "text-slate-300 hover:bg-white/10 hover:text-white"}`}><Icon size={18} />{item.label}<ChevronRight size={16} className="ml-auto opacity-60" /></button>; })}</nav><div className="mt-auto rounded-2xl border border-white/10 bg-white/5 p-3"><p className="text-xs leading-relaxed text-slate-300">Finance records do not change GRN or stock. Inventory stays with your existing receiving flow.</p><button onClick={() => logoutOrReturnToDepartmentSelector()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2.5 text-sm font-bold text-rose-200"><LogOut size={16} />Logout</button></div></aside><main className="min-w-0 flex-1 bg-slate-50"><header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-5 lg:px-7"><div><div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-white lg:hidden"><Landmark size={18} /></span><div><p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-600">RMS · Finance department</p><h1 className="mt-1 text-xl font-black tracking-tight text-slate-900">{activeLabel}</h1></div></div></div><div className="flex items-center gap-2"><InternalNotificationBell /><InternalChatPanel /><button onClick={() => setActive((a) => (a === "settings" ? "dashboard" : "settings"))} title="Settings" aria-label="Open Settings" className={`grid h-9 w-9 place-items-center rounded-xl border transition ${active === "settings" ? "border-indigo-300 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}><Settings size={16} /></button>{active !== "settings" && <button onClick={load} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"><RefreshCw size={16} />Refresh</button>}{active !== "settings" && <button onClick={() => openVoucher()} className="hidden items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-700 sm:inline-flex"><FilePlus2 size={16} />New voucher</button>}</div></header><div className="border-b border-slate-200 bg-white px-3 py-2 lg:hidden"><div className="flex gap-2 overflow-x-auto">{navItems.filter((item) => hasFinanceTab(item.id)).map((item) => <button key={item.id} onClick={() => setActive(item.id)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-bold ${active === item.id ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"}`}>{item.label}</button>)}</div></div><div className="p-4 lg:p-7">{content()}</div></main></div>{voucherModal && <Modal title="Post finance voucher" onClose={() => setVoucherModal(false)}><VoucherForm defaults={voucherDefaults} onClose={() => setVoucherModal(false)} onSaved={load} /></Modal>}{paymentInvoice && <Modal title="Record vendor payment" onClose={() => setPaymentInvoice(null)}><PaymentForm invoice={paymentInvoice} onClose={() => setPaymentInvoice(null)} onSaved={load} /></Modal>}</div>;
}
