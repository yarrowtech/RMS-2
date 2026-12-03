import { useEffect, useState } from "react";
import { FaTags, FaPlus, FaTrash, FaToggleOn, FaToggleOff, FaCamera } from "react-icons/fa";
import { ReportHeader, SectionCard, EmptyState, LoadingState, ErrorState } from "./reportKit.jsx";
import { API, getAdminToken, fmtINR } from "./reportUtils.js";
import BarcodeScanModal from "../common/BarcodeScanModal";

// Appends a scanned barcode to a comma-separated field instead of replacing
// it, so scanning multiple items in a row builds up the list.
function appendBarcode(current, scanned) {
  const existing = current.split(",").map((s) => s.trim()).filter(Boolean);
  if (existing.includes(scanned)) return current;
  return [...existing, scanned].join(", ");
}

// Automatic promotional pricing (BOGO / Buy X Get Y, bundle/combo pricing,
// minimum-purchase and tiered discounts) — distinct from the per-barcode
// Discount Manager (a flat manual markdown) and from the free-text
// "Promotion type" label at POS billing (which calculates nothing).
// Backend: promotions_routes.py.

// Tenant-wide, same as Discount Manager — a store admin only reaches this
// page when HQ has explicitly granted "discount_promotions_manager".
function isStoreScopedAdmin() {
  return Boolean(localStorage.getItem("admin_store_id") || localStorage.getItem("store_id"));
}

async function apiCall(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${getAdminToken()}`, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status}).`);
  return data;
}

const RULE_TYPE_LABELS = {
  bogo: "Buy 1 Get 1 Free (BOGO)",
  buy_x_get_y: "Buy X Get Y free / % off",
  bundle: "Bundle / combo pricing",
  min_purchase: "Minimum purchase discount",
  tiered: "Tiered / slab discount",
};

const EMPTY_FORM = {
  name: "", rule_type: "bogo", enabled: true, starts_at: "", ends_at: "",
  barcodes: "", department_match: "", section_match: "",
  buy_qty: 1, get_qty: 1, get_discount_pct: 100,
  bundle_barcodes: "", bundle_price: "",
  tiers: [{ min_amount: "", discount_type: "percent", discount_value: "" }],
};

function PromotionForm({ initial, onSaved, onCancel }) {
  const [form, setForm] = useState(initial || EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [scanField, setScanField] = useState(null); // "barcodes" | "bundle_barcodes" | null

  const set = (patch) => setForm((p) => ({ ...p, ...patch }));

  const onScanned = (text) => {
    setScanField(null);
    set({ [scanField]: appendBarcode(form[scanField], text) });
  };

  const setTier = (idx, patch) => setForm((p) => ({
    ...p, tiers: p.tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
  }));
  const addTier = () => setForm((p) => ({ ...p, tiers: [...p.tiers, { min_amount: "", discount_type: "percent", discount_value: "" }] }));
  const removeTier = (idx) => setForm((p) => ({ ...p, tiers: p.tiers.filter((_, i) => i !== idx) }));

  const save = async () => {
    setSaving(true); setError("");
    try {
      const payload = {
        name: form.name.trim(), rule_type: form.rule_type, enabled: form.enabled,
        starts_at: form.starts_at, ends_at: form.ends_at,
        barcodes: form.barcodes.split(",").map((s) => s.trim()).filter(Boolean),
        department_match: form.department_match.trim(), section_match: form.section_match.trim(),
        buy_qty: Number(form.buy_qty) || 1, get_qty: Number(form.get_qty) || 1,
        get_discount_pct: Number(form.get_discount_pct) || 0,
        bundle_barcodes: form.bundle_barcodes.split(",").map((s) => s.trim()).filter(Boolean),
        bundle_price: Number(form.bundle_price) || 0,
        tiers: form.tiers
          .filter((t) => t.min_amount !== "" && t.discount_value !== "")
          .map((t) => ({ min_amount: Number(t.min_amount), discount_type: t.discount_type, discount_value: Number(t.discount_value) })),
      };
      if (initial?.id) {
        await apiCall(`/api/promotions/${initial.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await apiCall("/api/promotions", { method: "POST", body: JSON.stringify(payload) });
      }
      onSaved();
    } catch (err) {
      setError(err.message || "Could not save this promotion.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1">Promotion name *</label>
          <input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Winter BOGO"
            className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1">Rule type *</label>
          <select value={form.rule_type} onChange={(e) => set({ rule_type: e.target.value })}
            className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm">
            {Object.entries(RULE_TYPE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
      </div>

      {(form.rule_type === "bogo" || form.rule_type === "buy_x_get_y") && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">Applies to</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Barcodes (comma-separated)</label>
              <div className="flex gap-1.5">
                <input value={form.barcodes} onChange={(e) => set({ barcodes: e.target.value })} placeholder="A1140419, A1140420"
                  className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
                <button type="button" onClick={() => setScanField("barcodes")} title="Scan barcode with camera"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
                  <FaCamera size={12} />
                </button>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Or department contains</label>
              <input value={form.department_match} onChange={(e) => set({ department_match: e.target.value })} placeholder="e.g. Saree"
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Or section contains</label>
              <input value={form.section_match} onChange={(e) => set({ section_match: e.target.value })} placeholder="e.g. Fabric"
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
          </div>
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wide pt-1">Offer</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Buy qty</label>
              <input type="number" min={1} value={form.buy_qty} onChange={(e) => set({ buy_qty: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Get qty</label>
              <input type="number" min={1} value={form.get_qty} onChange={(e) => set({ get_qty: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Discount on "get" units (%, 100=free)</label>
              <input type="number" min={0} max={100} value={form.get_discount_pct} onChange={(e) => set({ get_discount_pct: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">Example: Buy qty 1, Get qty 1, 100% → classic "Buy 1 Get 1 Free." Buy qty 2, Get qty 1, 50% → "Buy 2, get a 3rd at half price."</p>
        </div>
      )}

      {form.rule_type === "bundle" && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Bundle barcodes (comma-separated, at least 2)</label>
            <div className="flex gap-1.5">
              <input value={form.bundle_barcodes} onChange={(e) => set({ bundle_barcodes: e.target.value })} placeholder="SHIRT123, TROUSER456"
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
              <button type="button" onClick={() => setScanField("bundle_barcodes")} title="Scan barcode with camera"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
                <FaCamera size={12} />
              </button>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Combined bundle price (₹)</label>
            <input type="number" min={0} value={form.bundle_price} onChange={(e) => set({ bundle_price: e.target.value })}
              className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
          </div>
          <p className="text-[11px] text-slate-500">When a customer buys one of each barcode above, the combined price is charged instead of the sum of individual prices.</p>
        </div>
      )}

      {(form.rule_type === "min_purchase" || form.rule_type === "tiered") && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">
            {form.rule_type === "min_purchase" ? "Minimum spend threshold" : "Tiers (highest qualifying tier applies)"}
          </p>
          {form.tiers.map((t, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Bill total ≥ (₹)</label>
                <input type="number" min={0} value={t.min_amount} onChange={(e) => setTier(i, { min_amount: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Discount type</label>
                <select value={t.discount_type} onChange={(e) => setTier(i, { discount_type: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs">
                  <option value="percent">Percent</option>
                  <option value="flat">Flat ₹</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Value</label>
                <input type="number" min={0} value={t.discount_value} onChange={(e) => setTier(i, { discount_value: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
              </div>
              {form.rule_type === "tiered" && form.tiers.length > 1 && (
                <button type="button" onClick={() => removeTier(i)} className="h-9 px-2 text-rose-500 hover:text-rose-700"><FaTrash size={12} /></button>
              )}
            </div>
          ))}
          {form.rule_type === "tiered" && (
            <button type="button" onClick={addTier} className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800">
              <FaPlus size={10} /> Add another tier
            </button>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1">Starts at (optional)</label>
          <input type="datetime-local" value={form.starts_at} onChange={(e) => set({ starts_at: e.target.value })}
            className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-600 mb-1">Ends at (optional)</label>
          <input type="datetime-local" value={form.ends_at} onChange={(e) => set({ ends_at: e.target.value })}
            className="w-full h-10 rounded-lg border border-slate-200 px-3 text-sm" />
        </div>
        <label className="flex items-center gap-2 text-sm font-bold text-slate-700 self-end pb-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Enabled
        </label>
      </div>

      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

      <div className="flex gap-2 pt-1">
        <button onClick={onCancel} className="flex-1 h-10 rounded-lg border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button onClick={save} disabled={saving || !form.name.trim()} className="flex-1 h-10 rounded-lg bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 disabled:opacity-50">
          {saving ? "Saving…" : "Save promotion"}
        </button>
      </div>

      {scanField && (
        <BarcodeScanModal
          title="Scan barcode to add to the list"
          onDetected={onScanned}
          onClose={() => setScanField(null)}
        />
      )}
    </div>
  );
}

export default function InventoryManagementPromotions() {
  const [promotions, setPromotions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);

  const load = async () => {
    setLoading(true); setError("");
    try {
      const body = await apiCall("/api/promotions");
      setPromotions(body.data || []);
    } catch (err) {
      setError(err.message || "Could not load promotions.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const toggleEnabled = async (promo) => {
    try {
      await apiCall(`/api/promotions/${promo.id}`, {
        method: "PATCH",
        body: JSON.stringify({ ...promo, enabled: !promo.enabled }),
      });
      load();
    } catch (err) { setError(err.message || "Could not update promotion."); }
  };

  const remove = async (promo) => {
    if (!window.confirm(`Delete promotion "${promo.name}"? This cannot be undone.`)) return;
    try {
      await apiCall(`/api/promotions/${promo.id}`, { method: "DELETE" });
      load();
    } catch (err) { setError(err.message || "Could not delete promotion."); }
  };

  const describeRule = (p) => {
    if (p.rule_type === "bogo" || p.rule_type === "buy_x_get_y") {
      const scope = p.barcodes?.length ? `${p.barcodes.length} barcode(s)` : (p.department_match ? `dept "${p.department_match}"` : `section "${p.section_match}"`);
      return `Buy ${p.buy_qty}, get ${p.get_qty} at ${p.get_discount_pct}% off — on ${scope}`;
    }
    if (p.rule_type === "bundle") return `${p.bundle_barcodes?.length || 0} items bundled at ${fmtINR(p.bundle_price)}`;
    if (p.rule_type === "min_purchase" || p.rule_type === "tiered") {
      return (p.tiers || []).map((t) => `≥${fmtINR(t.min_amount)}: ${t.discount_type === "flat" ? fmtINR(t.discount_value) : `${t.discount_value}%`} off`).join(" · ");
    }
    return "";
  };

  return (
    <div className="p-6">
      <ReportHeader
        icon={FaTags}
        title="Promotions"
        subtitle="Automatic promotional pricing — BOGO, Buy X Get Y, bundle/combo pricing, and bill-level minimum-purchase or tiered discounts. These calculate and apply themselves at billing, unlike a manual discount."
      />

      {isStoreScopedAdmin() && (
        <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          You're setting this for every store in your tenant, not just your own store — HQ has granted you tenant-wide Promotions access.
        </div>
      )}

      <div className="flex justify-end mb-4">
        {!showForm && (
          <button onClick={() => { setEditing(null); setShowForm(true); }}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 h-10 text-sm font-bold text-white hover:bg-indigo-700">
            <FaPlus size={12} /> New promotion
          </button>
        )}
      </div>

      {showForm && (
        <div className="mb-5">
          <PromotionForm
            initial={editing}
            onSaved={() => { setShowForm(false); setEditing(null); load(); }}
            onCancel={() => { setShowForm(false); setEditing(null); }}
          />
        </div>
      )}

      {error && <div className="mb-4"><ErrorState message={error} /></div>}

      <SectionCard title="All promotions" subtitle="Enable/disable, or delete a rule. Rules only apply while Enabled and within their date window.">
        {loading ? <LoadingState /> : promotions.length === 0 ? (
          <EmptyState label="No promotions set up yet." />
        ) : (
          <div className="space-y-2">
            {promotions.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-800">{p.name} <span className="ml-1 text-[10px] font-semibold uppercase text-indigo-500">{RULE_TYPE_LABELS[p.rule_type]}</span></p>
                  <p className="text-xs text-slate-500 mt-0.5">{describeRule(p)}</p>
                  {(p.starts_at || p.ends_at) && (
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {p.starts_at ? `From ${new Date(p.starts_at).toLocaleString("en-IN")}` : "No start"} — {p.ends_at ? new Date(p.ends_at).toLocaleString("en-IN") : "no end"}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={() => toggleEnabled(p)} title={p.enabled ? "Disable" : "Enable"} className={p.enabled ? "text-emerald-600" : "text-slate-300"}>
                    {p.enabled ? <FaToggleOn size={22} /> : <FaToggleOff size={22} />}
                  </button>
                  <button onClick={() => { setEditing({ ...p, barcodes: (p.barcodes || []).join(", "), bundle_barcodes: (p.bundle_barcodes || []).join(", "), tiers: p.tiers?.length ? p.tiers : EMPTY_FORM.tiers }); setShowForm(true); }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                    Edit
                  </button>
                  <button onClick={() => remove(p)} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-100">
                    <FaTrash size={11} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
