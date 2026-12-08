import { useEffect, useRef, useState } from "react";
import { FaTags, FaPlus, FaTrash, FaToggleOn, FaToggleOff, FaCamera } from "react-icons/fa";
import { ReportHeader, SectionCard, EmptyState, LoadingState, ErrorState } from "./reportKit.jsx";
import { API, getAdminToken, fetchReport, fmtINR } from "./reportUtils.js";
import BarcodeScanModal from "../common/BarcodeScanModal";

// A typeable, searchable dropdown over the tenant's own division/section
// values (same component and /inventory/filter-tree source
// InventoryManagementStockTake.jsx and Discount Manager already use) --
// types to filter, click or Enter to pick, but still degrades to free text
// since a promotion's match here is "contains", not validated against the
// catalog.
function SearchableSelect({ value, onChange, options, placeholder, disabled }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    const onClickAway = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onClickAway);
    return () => document.removeEventListener("mousedown", onClickAway);
  }, []);

  const filtered = (options || []).filter((o) => !value || o.toLowerCase().includes(value.toLowerCase()));

  return (
    <div className="relative" ref={boxRef}>
      <input
        className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
      />
      {open && !disabled && filtered.length > 0 && (
        <div className="absolute z-20 mt-1 w-full max-h-52 overflow-y-auto rounded-xl border border-blue-200 bg-white shadow-lg">
          {filtered.map((o) => (
            <button
              key={o}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); onChange(o); setOpen(false); }}
              className="block w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-blue-50"
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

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

// Same generic hints Discount Manager's rule form uses -- category2 is
// always "Brand"; category1/3/4/5/6 mean something different per product
// type (see backend /inventory-products/types/labels).
const CATEGORY_SLOT_HINTS = {
  category1_match: "e.g. Design No. (garment) / Item Code (fmcg, general)",
  category3_match: "e.g. Style (garment) / Pack Type (fmcg) / Type-Model (general)",
  category4_match: "e.g. Pattern (garment) / Weight-Volume (fmcg) / Specification (general)",
  category5_match: "e.g. Size Range (garment) / Flavour (fmcg) / Unit (general)",
  category6_match: "e.g. Ageing/Season (garment) / Shelf Life (fmcg) / Warranty (general)",
};

const EMPTY_FORM = {
  name: "", rule_type: "bogo", enabled: true, starts_at: "", ends_at: "",
  barcodes: "", division_match: "", department_match: "", section_match: "", brand_match: "",
  category1_match: "", category3_match: "", category4_match: "", category5_match: "", category6_match: "",
  created_from: "", created_to: "", price_basis: "mrp", price_from: "", price_to: "",
  buy_qty: 1, get_qty: 1, get_discount_pct: 100,
  bundle_barcodes: "", bundle_price: "",
  tiers: [{ min_amount: "", discount_type: "percent", discount_value: "" }],
};

function PromotionForm({ initial, mapping, onSaved, onCancel }) {
  const [form, setForm] = useState(initial || EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [scanField, setScanField] = useState(null); // "barcodes" | "bundle_barcodes" | null

  // Cascading, same as Discount Manager's rule form: section narrows to
  // the chosen division, department narrows to the chosen division+section.
  const divisionOptions = Object.keys(mapping || {}).sort();
  const sectionOptions = form.division_match && mapping[form.division_match] ? Object.keys(mapping[form.division_match]).sort() : [];
  const departmentOptions = form.division_match && form.section_match && mapping[form.division_match]?.[form.section_match]
    ? [...mapping[form.division_match][form.section_match]].sort() : [];

  const set = (patch) => setForm((p) => ({ ...p, ...patch }));

  const onScanned = (text) => {
    // Stays open for multiple scans in a row (BarcodeScanModal's
    // continuous mode) -- the field to append to is captured once per
    // open, via the functional updater, so it's never stale across scans.
    const field = scanField;
    setForm((p) => ({ ...p, [field]: appendBarcode(p[field], text) }));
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
        division_match: form.division_match.trim(), department_match: form.department_match.trim(),
        section_match: form.section_match.trim(), brand_match: form.brand_match.trim(),
        category1_match: form.category1_match.trim(), category3_match: form.category3_match.trim(),
        category4_match: form.category4_match.trim(), category5_match: form.category5_match.trim(),
        category6_match: form.category6_match.trim(),
        created_from: form.created_from, created_to: form.created_to,
        price_basis: form.price_basis,
        price_from: form.price_from === "" ? null : Number(form.price_from),
        price_to: form.price_to === "" ? null : Number(form.price_to),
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
            <div className="sm:col-span-3">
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
          </div>
          <p className="text-[11px] text-slate-500">
            — or match any item that satisfies <b>every</b> filter set below (division AND brand AND price range AND …, not just any one):
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Division contains</label>
              <SearchableSelect value={form.division_match} options={divisionOptions} placeholder="Type or pick…"
                onChange={(v) => set({ division_match: v, section_match: "", department_match: "" })} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Section contains</label>
              <SearchableSelect value={form.section_match} options={sectionOptions} placeholder="Type or pick…"
                onChange={(v) => set({ section_match: v, department_match: "" })} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Department contains</label>
              <SearchableSelect value={form.department_match} options={departmentOptions} placeholder="Type or pick…"
                onChange={(v) => set({ department_match: v })} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Brand contains</label>
              <input value={form.brand_match} onChange={(e) => set({ brand_match: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
            {[1, 3, 4, 5, 6].map((i) => (
              <div key={i}>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Category {i} contains</label>
                <input value={form[`category${i}_match`]} onChange={(e) => set({ [`category${i}_match`]: e.target.value })}
                  placeholder={CATEGORY_SLOT_HINTS[`category${i}_match`]}
                  className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
              </div>
            ))}
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Created from</label>
              <input type="date" value={form.created_from} onChange={(e) => set({ created_from: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Created to</label>
              <input type="date" value={form.created_to} onChange={(e) => set({ created_to: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Price basis</label>
              <select value={form.price_basis} onChange={(e) => set({ price_basis: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs font-semibold">
                <option value="mrp">MRP</option>
                <option value="selling_price">Selling price</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Price from</label>
              <input type="number" min="0" value={form.price_from} onChange={(e) => set({ price_from: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Price to</label>
              <input type="number" min="0" value={form.price_to} onChange={(e) => set({ price_to: e.target.value })}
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
          title="Scan barcodes to add to the list"
          continuous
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

  const [mapping, setMapping] = useState({});
  useEffect(() => {
    fetchReport("/inventory/filter-tree").then((body) => setMapping(body.data || {})).catch(() => {});
  }, []);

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
      const filters = [
        p.division_match && `Division~${p.division_match}`,
        p.section_match && `Section~${p.section_match}`,
        p.department_match && `Dept~${p.department_match}`,
        p.brand_match && `Brand~${p.brand_match}`,
        ...[1, 3, 4, 5, 6].map((i) => p[`category${i}_match`] && `Cat${i}~${p[`category${i}_match`]}`),
        (p.price_from || p.price_to) && `${p.price_basis} ${p.price_from || 0}-${p.price_to || "∞"}`,
      ].filter(Boolean).join(" · ");
      const scope = p.barcodes?.length ? `${p.barcodes.length} barcode(s)${filters ? ` + ${filters}` : ""}` : (filters || "no scope set");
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
            mapping={mapping}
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
                  <button onClick={() => { setEditing({ ...p, barcodes: (p.barcodes || []).join(", "), bundle_barcodes: (p.bundle_barcodes || []).join(", "), tiers: p.tiers?.length ? p.tiers : EMPTY_FORM.tiers, price_from: p.price_from ?? "", price_to: p.price_to ?? "" }); setShowForm(true); }}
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
