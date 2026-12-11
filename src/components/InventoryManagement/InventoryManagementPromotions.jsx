import { useEffect, useRef, useState } from "react";
import { FaTags, FaPlus, FaTrash, FaToggleOn, FaToggleOff, FaCamera, FaFileImport, FaDownload } from "react-icons/fa";
import Papa from "papaparse";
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

// Comma AND newline both count as separators -- a plain text <input> can't
// hold a real line break (Enter does nothing useful outside a <form>), and
// pasting a multi-line list (e.g. a column copied out of Excel) makes
// browsers collapse the line breaks on paste, mashing entries together
// with no comma between them. Splitting on either character means typed
// commas, a multi-line paste, and a textarea all parse the same list
// correctly instead of silently merging into one unmatchable string.
function splitBarcodeList(text) {
  return (text || "").split(/[,\n\r]+/).map((s) => s.trim()).filter(Boolean);
}

// Appends a scanned barcode to the list instead of replacing it, so
// scanning multiple items in a row builds up the list.
function appendBarcode(current, scanned) {
  const existing = splitBarcodeList(current);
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
  quantity_tiers: "Buy more, save more (quantity tiers)",
  fixed_price: "Fixed price (flat rate, e.g. ₹99 rack)",
  min_purchase: "Minimum purchase discount",
  tiered: "Tiered / slab discount",
  vip_discount: "VIP / member discount",
  repeat_customer: "Repeat customer discount",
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
  store_ids: [],
  barcodes: "", division_match: "", department_match: "", section_match: "", brand_match: "",
  category1_match: "", category3_match: "", category4_match: "", category5_match: "", category6_match: "",
  created_from: "", created_to: "", price_basis: "mrp", price_from: "", price_to: "",
  buy_qty: 1, get_qty: 1, get_discount_pct: 100,
  bundle_barcodes: "", bundle_price: "",
  fixed_price: "",
  tiers: [{ min_amount: "", discount_type: "percent", discount_value: "" }],
  qty_tiers: [{ min_qty: "", discount_type: "percent", discount_value: "" }],
  discount_type: "percent", discount_value: "", min_bill_count: 2,
};

function PromotionForm({ initial, mapping, stores, onSaved, onCancel }) {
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

  const setQtyTier = (idx, patch) => setForm((p) => ({
    ...p, qty_tiers: p.qty_tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
  }));
  const addQtyTier = () => setForm((p) => ({ ...p, qty_tiers: [...p.qty_tiers, { min_qty: "", discount_type: "percent", discount_value: "" }] }));
  const removeQtyTier = (idx) => setForm((p) => ({ ...p, qty_tiers: p.qty_tiers.filter((_, i) => i !== idx) }));

  const save = async () => {
    setSaving(true); setError("");
    try {
      const payload = {
        name: form.name.trim(), rule_type: form.rule_type, enabled: form.enabled,
        starts_at: form.starts_at, ends_at: form.ends_at,
        store_ids: form.store_ids,
        barcodes: splitBarcodeList(form.barcodes),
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
        bundle_barcodes: splitBarcodeList(form.bundle_barcodes),
        bundle_price: Number(form.bundle_price) || 0,
        fixed_price: Number(form.fixed_price) || 0,
        tiers: form.tiers
          .filter((t) => t.min_amount !== "" && t.discount_value !== "")
          .map((t) => ({ min_amount: Number(t.min_amount), discount_type: t.discount_type, discount_value: Number(t.discount_value) })),
        qty_tiers: form.qty_tiers
          .filter((t) => t.min_qty !== "" && t.discount_value !== "")
          .map((t) => ({ min_qty: Number(t.min_qty), discount_type: t.discount_type, discount_value: Number(t.discount_value) })),
        discount_type: form.discount_type, discount_value: Number(form.discount_value) || 0,
        min_bill_count: Number(form.min_bill_count) || 1,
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

      <div>
        <span className="mb-1 block text-xs font-bold text-slate-600">Which store(s) does this offer run at?</span>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => set({ store_ids: [] })}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${form.store_ids.length === 0 ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
            All stores
          </button>
          {(stores || []).map((s) => (
            <button key={s.id} type="button"
              onClick={() => set({ store_ids: form.store_ids.includes(s.id) ? form.store_ids.filter((x) => x !== s.id) : [...form.store_ids, s.id] })}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${form.store_ids.includes(s.id) ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
              {s.name || s.code}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-slate-400">Leave on "All stores" to run this everywhere in the tenant. Pick one or more specific stores to limit it to only those branches.</p>
      </div>

      {(form.rule_type === "bogo" || form.rule_type === "buy_x_get_y" || form.rule_type === "quantity_tiers" || form.rule_type === "fixed_price") && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">Applies to</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Barcodes (comma-separated, or one per line)</label>
              <div className="flex gap-1.5">
                <textarea value={form.barcodes} onChange={(e) => set({ barcodes: e.target.value })} placeholder={"A1140419, A1140420\nor one per line"} rows={2}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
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
          {(form.rule_type === "bogo" || form.rule_type === "buy_x_get_y") && (
            <>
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
            </>
          )}

          {form.rule_type === "quantity_tiers" && (
            <>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wide pt-1">Quantity tiers (highest qualifying tier applies)</p>
              {form.qty_tiers.map((t, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Buy qty ≥</label>
                    <input type="number" min={1} value={t.min_qty} onChange={(e) => setQtyTier(i, { min_qty: e.target.value })}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Discount type</label>
                    <select value={t.discount_type} onChange={(e) => setQtyTier(i, { discount_type: e.target.value })}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs">
                      <option value="percent">Percent</option>
                      <option value="flat">Flat ₹ per unit</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">Value</label>
                    <input type="number" min={0} value={t.discount_value} onChange={(e) => setQtyTier(i, { discount_value: e.target.value })}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
                  </div>
                  {form.qty_tiers.length > 1 && (
                    <button type="button" onClick={() => removeQtyTier(i)} className="h-9 px-2 text-rose-500 hover:text-rose-700"><FaTrash size={12} /></button>
                  )}
                </div>
              ))}
              <button type="button" onClick={addQtyTier} className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800">
                <FaPlus size={10} /> Add another tier
              </button>
              <p className="text-[11px] text-slate-500">Example: "Buy qty ≥ 2 → 10% off", "Buy qty ≥ 3 → 15% off" — a customer buying 3+ matching units gets the 15% tier, not both added together.</p>
            </>
          )}

          {form.rule_type === "fixed_price" && (
            <>
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wide pt-1">Flat price</p>
              <div className="sm:w-1/3">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Every matching item sells at (₹)</label>
                <input type="number" min={0} value={form.fixed_price} onChange={(e) => set({ fixed_price: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
              </div>
              <p className="text-[11px] text-slate-500">
                Any item matching the scope above rings up at this price, whatever its own MRP/selling price is (an item already cheaper than this is left alone, never marked up).
                For several price buckets at once (e.g. ₹99 / ₹299 / ₹699 racks), create one Fixed Price promotion per bucket, each scoped to its own items.
              </p>
            </>
          )}
        </div>
      )}

      {form.rule_type === "bundle" && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Bundle barcodes (comma-separated, or one per line — at least 2)</label>
            <div className="flex gap-1.5">
              <textarea value={form.bundle_barcodes} onChange={(e) => set({ bundle_barcodes: e.target.value })} placeholder={"SHIRT123, TROUSER456\nor one per line"} rows={2}
                className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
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

      {(form.rule_type === "vip_discount" || form.rule_type === "repeat_customer") && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wide">
            {form.rule_type === "vip_discount"
              ? "Applies whenever the customer on the bill is tagged VIP (see Loyalty → Customers at POS)"
              : "Applies once a customer has billed here at least this many times"}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            {form.rule_type === "repeat_customer" && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">Minimum visit count</label>
                <input type="number" min={1} value={form.min_bill_count} onChange={(e) => set({ min_bill_count: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Discount type</label>
              <select value={form.discount_type} onChange={(e) => set({ discount_type: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs">
                <option value="percent">Percent</option>
                <option value="flat">Flat ₹</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Value</label>
              <input type="number" min={0} value={form.discount_value} onChange={(e) => set({ discount_value: e.target.value })}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">Applies to the whole bill, after any item-level/BOGO/tiered discounts above have already reduced it.</p>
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

// Row shape shared by the Excel/CSV importer and the quick-add grid below
// -- both ultimately POST to the same /api/promotions/import-csv endpoint,
// so a row built by typing into the grid and a row parsed out of a
// spreadsheet go through the exact same backend validation/creation path.
const IMPORT_ROW_TYPES = ["bogo", "buy_x_get_y", "bundle", "quantity_tiers", "fixed_price"];
const IMPORT_ROW_TYPE_LABELS = {
  bogo: "BOGO", buy_x_get_y: "Buy X Get Y", bundle: "Bundle/combo", quantity_tiers: "Quantity tiers", fixed_price: "Fixed price",
};
const EMPTY_IMPORT_ROW = {
  name: "", offer_type: "bogo", enabled: "yes", starts_at: "", ends_at: "",
  barcodes: "", division: "", section: "", department: "", brand: "",
  category1: "", category3: "", category4: "", category5: "", category6: "",
  price_basis: "mrp", price_from: "", price_to: "", created_from: "", created_to: "",
  buy_qty: "1", get_qty: "1", get_discount_pct: "100",
  bundle_barcodes: "", bundle_price: "", qty_tiers: "", fixed_price: "",
};
const IMPORT_TEMPLATE_HEADERS = Object.keys(EMPTY_IMPORT_ROW);

function downloadImportTemplate() {
  import("xlsx").then((XLSX) => {
    const sample = [
      { ...EMPTY_IMPORT_ROW, name: "Buy 1 Get 1 Free — Shirts", offer_type: "bogo", barcodes: "", division: "Menswear", section: "Shirts", buy_qty: "1", get_qty: "1", get_discount_pct: "100" },
      { ...EMPTY_IMPORT_ROW, name: "Buy 2 get 3rd half price", offer_type: "buy_x_get_y", barcodes: "A1001,A1002", buy_qty: "2", get_qty: "1", get_discount_pct: "50" },
      { ...EMPTY_IMPORT_ROW, name: "Shirt + Trouser combo", offer_type: "bundle", bundle_barcodes: "A1001,B2002", bundle_price: "999" },
      { ...EMPTY_IMPORT_ROW, name: "Buy more save more — Socks", offer_type: "quantity_tiers", barcodes: "C3003", qty_tiers: "2:10,3:15" },
      { ...EMPTY_IMPORT_ROW, name: "₹99 flat rack", offer_type: "fixed_price", division: "Menswear", fixed_price: "99" },
    ];
    const ws = XLSX.utils.json_to_sheet(sample, { header: IMPORT_TEMPLATE_HEADERS });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Promotions");
    XLSX.writeFile(wb, "promotions_import_template.xlsx");
  });
}

// Normalises a spreadsheet row's headers (whatever case/spacing the
// uploader actually typed) onto EMPTY_IMPORT_ROW's exact keys, same
// "forgiving header" treatment InventoryManagementStockTake.jsx already
// gives its own Excel import.
function normaliseImportRow(raw) {
  const get = (...keys) => {
    for (const k of keys) {
      const hit = Object.keys(raw).find((h) => h.toLowerCase().replace(/[\s_]/g, "") === k.replace(/[\s_]/g, ""));
      if (hit && raw[hit] !== undefined && raw[hit] !== "") return String(raw[hit]);
    }
    return "";
  };
  return {
    name: get("name"), offer_type: get("offer_type", "offertype", "type"),
    enabled: get("enabled") || "yes", starts_at: get("starts_at", "startsat"), ends_at: get("ends_at", "endsat"),
    barcodes: get("barcodes"), division: get("division"), section: get("section"), department: get("department"),
    brand: get("brand"), category1: get("category1"), category3: get("category3"), category4: get("category4"),
    category5: get("category5"), category6: get("category6"),
    price_basis: get("price_basis", "pricebasis") || "mrp", price_from: get("price_from", "pricefrom"), price_to: get("price_to", "priceto"),
    created_from: get("created_from", "createdfrom"), created_to: get("created_to", "createdto"),
    buy_qty: get("buy_qty", "buyqty") || "1", get_qty: get("get_qty", "getqty") || "1",
    get_discount_pct: get("get_discount_pct", "getdiscountpct") || "100",
    bundle_barcodes: get("bundle_barcodes", "bundlebarcodes"), bundle_price: get("bundle_price", "bundleprice") || "0",
    qty_tiers: get("qty_tiers", "qtytiers"),
    fixed_price: get("fixed_price", "fixedprice") || "0",
  };
}

function ImportRowFields({ row, onChange }) {
  const set = (patch) => onChange({ ...row, ...patch });
  return (
    <div className="grid gap-2 sm:grid-cols-6">
      <input value={row.name} onChange={(e) => set({ name: e.target.value })} placeholder="Offer name *"
        className="h-8 rounded-lg border border-slate-200 px-2 text-xs sm:col-span-2" />
      <select value={row.offer_type} onChange={(e) => set({ offer_type: e.target.value })}
        className="h-8 rounded-lg border border-slate-200 px-2 text-xs">
        {IMPORT_ROW_TYPES.map((t) => <option key={t} value={t}>{IMPORT_ROW_TYPE_LABELS[t]}</option>)}
      </select>
      {row.offer_type === "bundle" ? (
        <>
          <input value={row.bundle_barcodes} onChange={(e) => set({ bundle_barcodes: e.target.value })} placeholder="Bundle barcodes (comma)"
            className="h-8 rounded-lg border border-slate-200 px-2 text-xs sm:col-span-2" />
          <input type="number" value={row.bundle_price} onChange={(e) => set({ bundle_price: e.target.value })} placeholder="Bundle price ₹"
            className="h-8 rounded-lg border border-slate-200 px-2 text-xs" />
        </>
      ) : (
        <input value={row.barcodes} onChange={(e) => set({ barcodes: e.target.value })} placeholder="Barcodes (comma, optional)"
          className="h-8 rounded-lg border border-slate-200 px-2 text-xs sm:col-span-2" />
      )}
      {(row.offer_type === "bogo" || row.offer_type === "buy_x_get_y") && (
        <>
          <input type="number" min={1} value={row.buy_qty} onChange={(e) => set({ buy_qty: e.target.value })} placeholder="Buy qty"
            className="h-8 rounded-lg border border-slate-200 px-2 text-xs" />
          <input type="number" min={1} value={row.get_qty} onChange={(e) => set({ get_qty: e.target.value })} placeholder="Get qty"
            className="h-8 rounded-lg border border-slate-200 px-2 text-xs" />
          <input type="number" min={0} max={100} value={row.get_discount_pct} onChange={(e) => set({ get_discount_pct: e.target.value })} placeholder="% off get qty"
            className="h-8 rounded-lg border border-slate-200 px-2 text-xs" />
        </>
      )}
      {row.offer_type === "quantity_tiers" && (
        <input value={row.qty_tiers} onChange={(e) => set({ qty_tiers: e.target.value })} placeholder='Tiers e.g. "2:10,3:15"'
          className="h-8 rounded-lg border border-slate-200 px-2 text-xs sm:col-span-2" />
      )}
      {row.offer_type === "fixed_price" && (
        <input type="number" min={0} value={row.fixed_price} onChange={(e) => set({ fixed_price: e.target.value })} placeholder="Flat price ₹"
          className="h-8 rounded-lg border border-slate-200 px-2 text-xs" />
      )}
    </div>
  );
}

// Multiple promotions typed directly into a grid (no file needed) --
// "+ Add row" for as many as needed, "Save all" posts every row in one
// batch to the same /api/promotions/import-csv endpoint the Excel
// importer below uses, so a bad row's error doesn't block the rest.
function PromotionQuickAddGrid({ stores, onSaved, onCancel }) {
  const [rows, setRows] = useState([{ ...EMPTY_IMPORT_ROW }]);
  const [storeIds, setStoreIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const setRow = (i, patch) => setRows((prev) => prev.map((r, idx) => (idx === i ? patch : r)));
  const addRow = () => setRows((prev) => [...prev, { ...EMPTY_IMPORT_ROW }]);
  const removeRow = (i) => setRows((prev) => prev.filter((_, idx) => idx !== i));

  const save = async () => {
    const validRows = rows.filter((r) => r.name.trim());
    if (!validRows.length) { setError("Give at least one row a name."); return; }
    setSaving(true); setError(""); setResult(null);
    try {
      const res = await apiCall("/api/promotions/import-csv", { method: "POST", body: JSON.stringify({ rows: validRows, store_ids: storeIds }) });
      setResult(res);
      if (!res.errors?.length) onSaved();
    } catch (err) {
      setError(err.message || "Could not save these promotions.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-slate-800">Add multiple promotions at once</p>
        <button type="button" onClick={onCancel} className="text-xs font-bold text-slate-500 hover:text-slate-700">Close</button>
      </div>
      <div>
        <span className="mb-1 block text-xs font-bold text-slate-600">Store(s) for all rows below</span>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setStoreIds([])}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${storeIds.length === 0 ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
            All stores
          </button>
          {(stores || []).map((s) => (
            <button key={s.id} type="button"
              onClick={() => setStoreIds((prev) => prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id])}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${storeIds.includes(s.id) ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
              {s.name || s.code}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        {rows.map((row, i) => (
          <div key={i} className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2">
            <span className="mt-1.5 w-5 shrink-0 text-center text-[11px] font-bold text-slate-400">{i + 1}</span>
            <div className="flex-1"><ImportRowFields row={row} onChange={(patch) => setRow(i, patch)} /></div>
            {rows.length > 1 && (
              <button type="button" onClick={() => removeRow(i)} className="mt-1 shrink-0 text-rose-500 hover:text-rose-700"><FaTrash size={11} /></button>
            )}
          </div>
        ))}
      </div>

      <button type="button" onClick={addRow} className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800">
        <FaPlus size={10} /> Add row
      </button>

      {result && (
        <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
          <p className="font-bold text-emerald-700">{result.created.length} promotion(s) created.</p>
          {result.errors?.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-rose-600">
              {result.errors.map((e) => <li key={e.row}>Row {e.row} ({e.name || "unnamed"}): {e.error}</li>)}
            </ul>
          )}
        </div>
      )}
      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-bold text-slate-600 hover:bg-slate-50">Close</button>
        <button type="button" onClick={save} disabled={saving} className="h-9 rounded-lg bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
          {saving ? "Saving…" : "Save all"}
        </button>
      </div>
    </div>
  );
}

// Bulk-create from an uploaded Excel/CSV file -- one promotion per row,
// each row's `offer_type` column deciding which kind of promotion it
// becomes. Same xlsx-or-Papa.parse dual path InventoryManagementStockTake.jsx
// already uses, so a genuine .xlsx binary file is actually parsed (not
// silently mishandled the way a CSV-only parser would).
function PromotionImportPanel({ stores, onImported, onCancel }) {
  const [rows, setRows] = useState([]);
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState("");
  const [storeIds, setStoreIds] = useState([]);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);

  const handleFile = async (file) => {
    setParseError(""); setResult(null); setFileName(file.name);
    if (/\.xlsx?$/i.test(file.name)) {
      try {
        const XLSX = await import("xlsx");
        const buf = await file.arrayBuffer();
        const workbook = XLSX.read(buf, { type: "array" });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const sheetRows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
        setRows(sheetRows.map((row) => {
          const raw = {};
          Object.entries(row).forEach(([header, value]) => { raw[String(header).trim()] = String(value ?? "").trim(); });
          return normaliseImportRow(raw);
        }));
      } catch (err) {
        setParseError(err.message || "Could not read that Excel file.");
      }
      return;
    }
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => setRows((res.data || []).map(normaliseImportRow)),
      error: (err) => setParseError(err.message || "Could not read that file."),
    });
  };

  // A loose "looks fillable" pre-check only -- the backend is the real
  // validator (it recognises aliases like "combo"/"qty tiers" too, and
  // reports a precise per-row error for anything it rejects), so this
  // isn't a strict match against IMPORT_ROW_TYPES.
  const validRows = rows.filter((r) => r.name.trim() && r.offer_type.trim());

  const runImport = async () => {
    if (!validRows.length) return;
    setImporting(true); setParseError(""); setResult(null);
    try {
      const res = await apiCall("/api/promotions/import-csv", { method: "POST", body: JSON.stringify({ rows: validRows, store_ids: storeIds }) });
      setResult(res);
      if (!res.errors?.length) onImported();
    } catch (err) {
      setParseError(err.message || "Import failed.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-slate-800">Import promotions from Excel/CSV</p>
        <button type="button" onClick={onCancel} className="text-xs font-bold text-slate-500 hover:text-slate-700">Close</button>
      </div>
      <p className="text-xs text-slate-600">
        One row = one promotion. Required columns: <code>name</code>, <code>offer_type</code> (bogo / buy_x_get_y / bundle / quantity_tiers / fixed_price) — plus whichever columns that type needs (buy_qty/get_qty, bundle_barcodes/bundle_price, qty_tiers like "2:10,3:15", fixed_price). Not sure of the exact columns? Download the template below.
      </p>
      <button type="button" onClick={downloadImportTemplate}
        className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800">
        <FaDownload size={10} /> Download template (.xlsx)
      </button>

      <input type="file" accept=".csv,.xlsx,.xls" onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} className="block text-xs" />
      {fileName && <p className="text-[11px] text-slate-500">{fileName}</p>}

      <div>
        <span className="mb-1 block text-xs font-bold text-slate-600">Store(s) for every row in this file</span>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setStoreIds([])}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${storeIds.length === 0 ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
            All stores
          </button>
          {(stores || []).map((s) => (
            <button key={s.id} type="button"
              onClick={() => setStoreIds((prev) => prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id])}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${storeIds.includes(s.id) ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
              {s.name || s.code}
            </button>
          ))}
        </div>
      </div>

      {rows.length > 0 && (
        <p className="text-xs text-slate-600">{validRows.length} of {rows.length} row(s) look valid (have a name and a recognised offer_type).</p>
      )}
      {parseError && <p className="text-xs font-semibold text-rose-600">{parseError}</p>}
      {result && (
        <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs">
          <p className="font-bold text-emerald-700">{result.created.length} promotion(s) created.</p>
          {result.errors?.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-rose-600">
              {result.errors.map((e) => <li key={e.row}>Row {e.row} ({e.name || "unnamed"}): {e.error}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="flex justify-end">
        <button type="button" onClick={runImport} disabled={importing || validRows.length === 0}
          className="h-9 rounded-lg bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
          {importing ? "Importing…" : `Create ${validRows.length} promotion(s)`}
        </button>
      </div>
    </div>
  );
}

export default function InventoryManagementPromotions() {
  const [promotions, setPromotions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showQuickAdd, setShowQuickAdd] = useState(false);

  const [mapping, setMapping] = useState({});
  useEffect(() => {
    fetchReport("/inventory/filter-tree").then((body) => setMapping(body.data || {})).catch(() => {});
  }, []);

  // Same store list Discount Manager's rule form already uses, for the
  // "which store(s) does this offer run at" chip picker.
  const [stores, setStores] = useState([]);
  useEffect(() => {
    fetchReport("/api/products/discounts/stores").then((body) => setStores(body.data || [])).catch(() => {});
  }, []);
  const storeName = (id) => stores.find((s) => s.id === id)?.name || id;

  // Loyalty program rates -- same "enabled by whoever can manage
  // Promotions" gate as everything else here (get_hq_or_promotions_manager_tenant
  // reads it; get_hq_tenant alone writes it -- a store admin who can see
  // this screen can see the rates but can't change them, same as HQ-only
  // write patterns elsewhere in Inventory).
  const [loyaltySettings, setLoyaltySettings] = useState(null);
  const [loyaltySaving, setLoyaltySaving] = useState(false);
  const loadLoyaltySettings = () => {
    fetchReport("/api/loyalty/settings").then((body) => setLoyaltySettings(body.data || null)).catch(() => {});
  };
  useEffect(() => { loadLoyaltySettings(); }, []);

  const saveLoyaltySettings = async () => {
    setLoyaltySaving(true);
    try {
      await apiCall("/api/loyalty/settings", { method: "PUT", body: JSON.stringify(loyaltySettings) });
      loadLoyaltySettings();
    } catch (err) {
      setError(err.message || "Could not save loyalty settings.");
    } finally {
      setLoyaltySaving(false);
    }
  };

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
    if (p.rule_type === "quantity_tiers") {
      const scope = p.barcodes?.length ? `${p.barcodes.length} barcode(s)` : "items matching the filters set";
      const tiers = (p.qty_tiers || []).map((t) => `≥${t.min_qty} units: ${t.discount_type === "flat" ? `${fmtINR(t.discount_value)}/unit` : `${t.discount_value}%`} off`).join(" · ");
      return `On ${scope} — ${tiers}`;
    }
    if (p.rule_type === "bundle") return `${p.bundle_barcodes?.length || 0} items bundled at ${fmtINR(p.bundle_price)}`;
    if (p.rule_type === "fixed_price") {
      const filters = [
        p.division_match && `Division~${p.division_match}`,
        p.section_match && `Section~${p.section_match}`,
        p.department_match && `Dept~${p.department_match}`,
        p.brand_match && `Brand~${p.brand_match}`,
      ].filter(Boolean).join(" · ");
      const scope = p.barcodes?.length ? `${p.barcodes.length} barcode(s)${filters ? ` + ${filters}` : ""}` : (filters || "no scope set");
      return `Flat price ${fmtINR(p.fixed_price)} on ${scope}`;
    }
    if (p.rule_type === "min_purchase" || p.rule_type === "tiered") {
      return (p.tiers || []).map((t) => `≥${fmtINR(t.min_amount)}: ${t.discount_type === "flat" ? fmtINR(t.discount_value) : `${t.discount_value}%`} off`).join(" · ");
    }
    const flatOrPct = p.discount_type === "flat" ? fmtINR(p.discount_value) : `${p.discount_value}%`;
    if (p.rule_type === "vip_discount") return `VIP-tagged customers get ${flatOrPct} off the bill`;
    if (p.rule_type === "repeat_customer") return `${flatOrPct} off from visit #${p.min_bill_count} onward`;
    return "";
  };

  return (
    <div className="p-6">
      <ReportHeader
        icon={FaTags}
        title="Promotions"
        subtitle="Automatic promotional pricing — BOGO, Buy X Get Y, bundle/combo pricing, bill-level minimum-purchase/tiered discounts, and VIP/repeat-customer loyalty discounts. These calculate and apply themselves at billing, unlike a manual discount."
      />

      <div className="mb-5 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
        <button type="button" onClick={() => setShowHelp((v) => !v)}
          className="flex w-full items-center justify-between text-left text-sm font-bold text-indigo-800">
          How do offers &amp; promotions actually work?
          <span className="text-xs font-semibold text-indigo-500">{showHelp ? "Hide" : "Show"}</span>
        </button>
        {showHelp && (
          <div className="mt-3 space-y-3 text-xs text-slate-700">
            <div>
              <p className="font-bold text-slate-800">1. Pick the offer type that matches what you want</p>
              <ul className="mt-1 ml-4 list-disc space-y-1">
                <li><b>Buy 1 Get 1 Free (BOGO)</b> / <b>Buy X Get Y</b> — the customer gets some units free or at a % off, for every matching "set" in the cart. e.g. Buy 2, get 1 free.</li>
                <li><b>Buy more, save more (quantity tiers)</b> — the discount % itself grows the more the customer buys. e.g. buy 2 units → 10% off, buy 3+ units → 15% off. Only the highest tier reached applies, it doesn't add up.</li>
                <li><b>Bundle / combo pricing</b> — buying one of each listed barcode together unlocks one fixed combined price.</li>
                <li><b>Fixed price</b> — any matching item rings up at one flat price regardless of its own MRP (e.g. a "₹99 rack"). For several price buckets, create one Fixed Price promotion per bucket.</li>
                <li><b>Minimum purchase / Tiered</b> — a discount on the whole bill once its total crosses a rupee threshold.</li>
                <li><b>VIP / member discount</b> — only applies when the cashier has tagged the customer "VIP" at POS.</li>
                <li><b>Repeat customer discount</b> — applies automatically once a customer's mobile number has billed here N or more times before.</li>
              </ul>
            </div>
            <div>
              <p className="font-bold text-slate-800">2. Choose which store(s) it runs at</p>
              <p className="mt-1">Every offer defaults to <b>All stores</b> — it fires at every branch in your tenant. Use the store picker in the form to limit an offer to one or a few specific branches only (e.g. a launch offer at just one new store).</p>
            </div>
            <div>
              <p className="font-bold text-slate-800">3. What happens if two offers both cover the same item?</p>
              <p className="mt-1">
                For item-targeted offers (BOGO/Buy X Get Y, Bundle, Quantity tiers), only <b>one</b> offer is ever applied to the same unit — whichever one gives the customer the bigger saving automatically wins, the rest are skipped for that item so nothing double-discounts. Bill-wide offers (Minimum purchase/Tiered, VIP, Repeat customer) are different — they're allowed to stack on top of whatever item-level offer already applied, since they act on the bill/customer, not on one specific item.
              </p>
            </div>
            <div>
              <p className="font-bold text-slate-800">4. Remember</p>
              <ul className="mt-1 ml-4 list-disc space-y-1">
                <li>An offer only fires while <b>Enabled</b> and inside its Starts/Ends window.</li>
                <li>This whole screen is for <i>automatic</i> offers calculated at billing — it's separate from the manual per-item % off in Discount Manager.</li>
              </ul>
            </div>
          </div>
        )}
      </div>

      {isStoreScopedAdmin() && (
        <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          You're setting this for every store in your tenant, not just your own store — HQ has granted you tenant-wide Promotions access.
        </div>
      )}

      {loyaltySettings && (
        <div className="mb-5 rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-bold text-slate-800 mb-1">Loyalty program</p>
          <p className="text-xs text-slate-500 mb-3">Powers the points balance and VIP tag shown at Cashier POS, and the "VIP / member" and "Repeat customer" promotion types above.</p>
          <div className="grid gap-3 sm:grid-cols-3 items-end">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-600 sm:col-span-3">
              <input type="checkbox" checked={loyaltySettings.enabled}
                disabled={isStoreScopedAdmin()}
                onChange={(e) => setLoyaltySettings((s) => ({ ...s, enabled: e.target.checked }))} />
              Loyalty points enabled (earning/redeeming at POS)
            </label>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">Earn 1 point per ₹</label>
              <input type="number" min={0} value={loyaltySettings.earn_rupees_per_point} disabled={isStoreScopedAdmin()}
                onChange={(e) => setLoyaltySettings((s) => ({ ...s, earn_rupees_per_point: Number(e.target.value) || 0 }))}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs disabled:bg-slate-100" />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">1 point redeemable for ₹</label>
              <input type="number" min={0} value={loyaltySettings.redeem_rupees_per_point} disabled={isStoreScopedAdmin()}
                onChange={(e) => setLoyaltySettings((s) => ({ ...s, redeem_rupees_per_point: Number(e.target.value) || 0 }))}
                className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs disabled:bg-slate-100" />
            </div>
            {!isStoreScopedAdmin() && (
              <button onClick={saveLoyaltySettings} disabled={loyaltySaving}
                className="h-9 rounded-lg bg-indigo-600 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
                {loyaltySaving ? "Saving…" : "Save loyalty settings"}
              </button>
            )}
          </div>
          {isStoreScopedAdmin() && <p className="mt-2 text-[11px] text-slate-400">Rates are HQ-managed — you can see them here but only HQ can change them.</p>}
        </div>
      )}

      {!showForm && !showImport && !showQuickAdd && (
        <div className="flex flex-wrap justify-end gap-2 mb-4">
          <button onClick={() => setShowQuickAdd(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 h-10 text-sm font-bold text-slate-700 hover:bg-slate-50">
            <FaPlus size={12} /> Add multiple
          </button>
          <button onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 h-10 text-sm font-bold text-slate-700 hover:bg-slate-50">
            <FaFileImport size={12} /> Import Excel/CSV
          </button>
          <button onClick={() => { setEditing(null); setShowForm(true); }}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 h-10 text-sm font-bold text-white hover:bg-indigo-700">
            <FaPlus size={12} /> New promotion
          </button>
        </div>
      )}

      {showForm && (
        <div className="mb-5">
          <PromotionForm
            initial={editing}
            mapping={mapping}
            stores={stores}
            onSaved={() => { setShowForm(false); setEditing(null); load(); }}
            onCancel={() => { setShowForm(false); setEditing(null); }}
          />
        </div>
      )}

      {showQuickAdd && (
        <div className="mb-5">
          <PromotionQuickAddGrid stores={stores} onSaved={() => { setShowQuickAdd(false); load(); }} onCancel={() => setShowQuickAdd(false)} />
        </div>
      )}

      {showImport && (
        <div className="mb-5">
          <PromotionImportPanel stores={stores} onImported={() => { setShowImport(false); load(); }} onCancel={() => setShowImport(false)} />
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
                  <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
                    {p.store_ids?.length ? `Store(s): ${p.store_ids.map(storeName).join(", ")}` : "All stores"}
                  </p>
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
                  <button onClick={() => { setEditing({ ...p, barcodes: (p.barcodes || []).join(", "), bundle_barcodes: (p.bundle_barcodes || []).join(", "), tiers: p.tiers?.length ? p.tiers : EMPTY_FORM.tiers, qty_tiers: p.qty_tiers?.length ? p.qty_tiers : EMPTY_FORM.qty_tiers, store_ids: p.store_ids || [], price_from: p.price_from ?? "", price_to: p.price_to ?? "" }); setShowForm(true); }}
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
