import { useEffect, useRef, useState } from "react";
import { FaTags, FaSearch, FaTimesCircle, FaCamera, FaMagic, FaFileImport, FaTrash, FaSyncAlt } from "react-icons/fa";
import Papa from "papaparse";
import { ReportHeader, StatTile, SectionCard, EmptyState, LoadingState, ErrorState } from "./reportKit.jsx";
import { API, getAdminToken, fetchReport, fmtINR, fmtNum, STATUS } from "./reportUtils.js";
import BarcodeScanModal from "../common/BarcodeScanModal";

async function postJSON(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${getAdminToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status}).`);
  return data;
}

async function patchJSON(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${getAdminToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status}).`);
  return data;
}

async function deleteJSON(path) {
  const res = await fetch(`${API}${path}`, { method: "DELETE", headers: { Authorization: `Bearer ${getAdminToken()}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status}).`);
  return data;
}

// Product/barcode-level discount — distinct from a cashier's manual
// bill-time discount. Set here, it's applied automatically the moment
// that barcode is scanned at POS (see discount_utils.py +
// cashier_routes.py's _product_to_pos/_variant_to_pos). Backend:
// products.py's /discounts/active, /discounts/search, /discounts/{barcode}.

// This tool is tenant-wide, not store-scoped like everything else a store
// admin normally touches — a store admin only reaches this page at all
// when HQ has explicitly granted "discount_promotions_manager" (see
// Hqadminmanagement.jsx). The banner below exists so that doesn't go
// unnoticed, since every other screen in this module quietly means "just
// my store."
function isStoreScopedAdmin() {
  return Boolean(localStorage.getItem("admin_store_id") || localStorage.getItem("store_id"));
}

async function putJSON(path, body) {
  const res = await fetch(`${API}${path}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${getAdminToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status}).`);
  return data;
}

function DiscountForm({ item, stores, onSaved, onCancel }) {
  const [enabled, setEnabled] = useState(item.discount_enabled ?? true);
  const [type, setType] = useState(item.discount_type || "percent");
  const [value, setValue] = useState(item.discount_value || "");
  const [startsAt, setStartsAt] = useState((item.discount_starts_at || "").slice(0, 10));
  const [endsAt, setEndsAt] = useState((item.discount_ends_at || "").slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Empty default fields on the product = applies to every store in the
  // tenant; a non-empty selection here writes ONLY a per-store override for
  // the picked stores, leaving the default and every other store untouched
  // (see discount_utils.resolve_discount_doc on the backend).
  const [scope, setScope] = useState("all");
  const [selectedStoreIds, setSelectedStoreIds] = useState([]);
  const storeDiscounts = item.store_discounts || {};
  const overrideCount = Object.keys(storeDiscounts).length;
  const storeName = (id) => stores?.find((s) => s.id === id)?.name || id;

  const toggleStore = (id) => setSelectedStoreIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);

  const editOverride = (storeId) => {
    const o = storeDiscounts[storeId] || {};
    setEnabled(o.discount_enabled ?? true);
    setType(o.discount_type || "percent");
    setValue(o.discount_value || "");
    setStartsAt((o.discount_starts_at || "").slice(0, 10));
    setEndsAt((o.discount_ends_at || "").slice(0, 10));
    setScope("specific");
    setSelectedStoreIds([storeId]);
  };

  const basePrice = Number(item.selling_price || item.mrp || 0);
  const previewValue = Number(value || 0);
  const previewPrice = !enabled || previewValue <= 0 ? basePrice
    : type === "flat" ? Math.max(basePrice - previewValue, 0)
    : Math.max(basePrice * (1 - previewValue / 100), 0);

  const save = async () => {
    if (scope === "specific" && selectedStoreIds.length === 0) {
      setError("Pick at least one store, or switch to \"All stores\".");
      return;
    }
    setSaving(true); setError("");
    try {
      await putJSON(`/api/products/discounts/${encodeURIComponent(item.barcode)}`, {
        discount_enabled: enabled,
        discount_type: type,
        discount_value: Number(value || 0),
        discount_starts_at: startsAt,
        discount_ends_at: endsAt,
        store_ids: scope === "specific" ? selectedStoreIds : [],
      });
      onSaved();
    } catch (err) {
      setError(err.message || "Could not save this discount.");
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    setSaving(true); setError("");
    try {
      await putJSON(`/api/products/discounts/${encodeURIComponent(item.barcode)}`, {
        discount_enabled: false, discount_type: type, discount_value: 0, discount_starts_at: "", discount_ends_at: "",
        store_ids: scope === "specific" ? selectedStoreIds : [],
      });
      onSaved();
    } catch (err) {
      setError(err.message || "Could not clear this discount.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="text-sm font-bold text-slate-800">{item.product_name}</p>
          <p className="text-xs text-slate-500">{item.barcode} {item.sku ? `· SKU ${item.sku}` : ""} · MRP {fmtINR(item.mrp)} · Selling price {fmtINR(basePrice)}</p>
        </div>
        <button type="button" onClick={onCancel} className="text-slate-400 hover:text-slate-600"><FaTimesCircle /></button>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-2.5">
        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
          <input type="radio" checked={scope === "all"} onChange={() => setScope("all")} /> All stores (default)
        </label>
        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
          <input type="radio" checked={scope === "specific"} onChange={() => setScope("specific")} /> Specific store(s)
        </label>
        {scope === "specific" && (
          <div className="flex flex-wrap gap-1.5">
            {(stores || []).map((s) => (
              <button key={s.id} type="button" onClick={() => toggleStore(s.id)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                  selectedStoreIds.includes(s.id) ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"
                }`}>
                {s.name || s.code}
              </button>
            ))}
            {!stores?.length && <span className="text-[11px] text-slate-400">No stores found.</span>}
          </div>
        )}
      </div>

      {overrideCount > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {Object.entries(storeDiscounts).map(([sid, o]) => (
            <button key={sid} type="button" onClick={() => editOverride(sid)}
              title="Click to edit this store's override"
              className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-700 hover:bg-teal-100">
              {storeName(sid)}: {o.discount_enabled ? (o.discount_type === "flat" ? `₹${o.discount_value} off` : `${o.discount_value}% off`) : "off"}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4" />
          Discount active
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Type</span>
          <select value={type} onChange={(e) => setType(e.target.value)} disabled={!enabled} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-50">
            <option value="percent">% off</option>
            <option value="flat">Flat ₹ off</option>
          </select>
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">{type === "flat" ? "₹ off" : "% off"}</span>
          <input type="number" min="0" value={value} onChange={(e) => setValue(e.target.value)} disabled={!enabled}
            className="h-9 w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-xs disabled:opacity-50" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Starts (optional)</span>
          <input type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} disabled={!enabled}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs disabled:opacity-50" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Ends (optional)</span>
          <input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} disabled={!enabled}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs disabled:opacity-50" />
        </label>
        <div className="ml-auto flex gap-2">
          {(item.discount_enabled) && (
            <button type="button" onClick={clear} disabled={saving} className="h-9 rounded-lg border border-rose-200 bg-white px-3 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50">
              Clear discount
            </button>
          )}
          <button type="button" onClick={save} disabled={saving} className="h-9 rounded-lg bg-[#2a78d6] px-4 text-xs font-bold text-white hover:bg-[#2367bd] disabled:opacity-50">
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      {enabled && previewValue > 0 && (
        <p className="mt-3 text-xs text-slate-600">
          Will bill at <span className="font-bold" style={{ color: STATUS.good }}>{fmtINR(previewPrice)}</span> instead of {fmtINR(basePrice)}
          {(startsAt || endsAt) && <> — active {startsAt ? `from ${startsAt}` : "now"}{endsAt ? ` until ${endsAt}` : ", no end date"}</>}.
        </p>
      )}
      {error && <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p>}
    </div>
  );
}

// category2 is always "Brand" (see backend /inventory-products/types/labels)
// -- category1/3/4/5/6 mean something different per product type (garment:
// Design No./Style/Pattern/Size Range/Ageing; fmcg: Item Code/Pack Type/
// Weight/Flavour/Shelf life; general: Item Code/Type/Spec/Unit/Warranty).
// Labelled generically here since a tenant can mix product types.
const CATEGORY_SLOT_HINTS = {
  category1_match: "e.g. Design No. (garment) / Item Code (fmcg, general)",
  category3_match: "e.g. Style (garment) / Pack Type (fmcg) / Type-Model (general)",
  category4_match: "e.g. Pattern (garment) / Weight-Volume (fmcg) / Specification (general)",
  category5_match: "e.g. Size Range (garment) / Flavour (fmcg) / Unit (general)",
  category6_match: "e.g. Ageing/Season (garment) / Shelf Life (fmcg) / Warranty (general)",
};

const EMPTY_RULE = {
  name: "", discount_type: "percent", discount_value: "", starts_at: "", ends_at: "",
  division_match: "", section_match: "", department_match: "", brand_match: "",
  category1_match: "", category3_match: "", category4_match: "", category5_match: "", category6_match: "",
  created_from: "", created_to: "", price_basis: "mrp", price_from: "", price_to: "",
  any_article: true, article_codes: "", store_ids: [],
};

// A typeable, searchable dropdown over the tenant's own division/section/
// department values (same component and /inventory/filter-tree source
// InventoryManagementStockTake.jsx already uses) -- types to filter, click
// or Enter to pick, but still degrades to free text since a rule's match
// here is "contains", not validated against the catalog.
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
        className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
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

function RuleForm({ stores, mapping, filterOptions, initial, onCreated, onCancel }) {
  const [form, setForm] = useState(initial || EMPTY_RULE);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  // Appends to the comma/newline list instead of replacing it, so repeated
  // scans build up the list -- same pattern Promotions' barcode field uses.
  const onScanned = (code) => {
    setForm((f) => {
      const existing = f.article_codes.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      if (existing.includes(code)) return f;
      return { ...f, article_codes: [...existing, code].join(", ") };
    });
  };

  const divisionOptions = Object.keys(mapping || {}).sort();
  const sectionOptions = form.division_match && mapping[form.division_match] ? Object.keys(mapping[form.division_match]).sort() : [];
  const departmentOptions = form.division_match && form.section_match && mapping[form.division_match]?.[form.section_match]
    ? [...mapping[form.division_match][form.section_match]].sort() : [];

  const toPayload = () => ({
    ...form,
    discount_value: Number(form.discount_value || 0),
    price_from: form.price_from === "" ? null : Number(form.price_from),
    price_to: form.price_to === "" ? null : Number(form.price_to),
    article_codes: form.any_article ? [] : form.article_codes.split(/[,\n]/).map((s) => s.trim()).filter(Boolean),
  });

  const runPreview = async () => {
    setPreviewing(true); setError(""); setPreview(null);
    try {
      const res = await postJSON("/api/discount-rules/preview", toPayload());
      setPreview(res);
    } catch (err) {
      setError(err.message || "Could not preview this rule.");
    } finally {
      setPreviewing(false);
    }
  };

  const save = async () => {
    if (!form.name.trim()) { setError("Give this rule a name."); return; }
    setSaving(true); setError("");
    try {
      if (initial?.id) {
        await patchJSON(`/api/discount-rules/${initial.id}`, toPayload());
      } else {
        await postJSON("/api/discount-rules", toPayload());
      }
      onCreated();
    } catch (err) {
      setError(err.message || "Could not save this rule.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-bold text-slate-800">{initial?.id ? "Edit discount rule" : "New discount rule"}</p>
        <button type="button" onClick={onCancel} className="text-slate-400 hover:text-slate-600"><FaTimesCircle /></button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="text-xs col-span-2">
          <span className="mb-1 block font-bold text-slate-500">Rule name</span>
          <input value={form.name} onChange={set("name")} placeholder="e.g. Winter clearance — Shirts"
            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Division contains</span>
          <SearchableSelect value={form.division_match} options={divisionOptions} placeholder="Type or pick…"
            onChange={(v) => setForm((f) => ({ ...f, division_match: v, section_match: "", department_match: "" }))} />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Section contains</span>
          <SearchableSelect value={form.section_match} options={sectionOptions} placeholder="Type or pick…"
            onChange={(v) => setForm((f) => ({ ...f, section_match: v, department_match: "" }))} />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Department contains</span>
          <SearchableSelect value={form.department_match} options={departmentOptions} placeholder="Type or pick…"
            onChange={(v) => setForm((f) => ({ ...f, department_match: v }))} />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Brand contains</span>
          <SearchableSelect value={form.brand_match} options={filterOptions.brand || []} placeholder="Type or pick…"
            onChange={(v) => setForm((f) => ({ ...f, brand_match: v }))} />
        </label>
        {[1, 3, 4, 5, 6].map((i) => (
          <label key={i} className="text-xs">
            <span className="mb-1 block font-bold text-slate-500">Category {i} contains</span>
            <SearchableSelect value={form[`category${i}_match`]} options={filterOptions[`category${i}`] || []}
              placeholder={CATEGORY_SLOT_HINTS[`category${i}_match`] || "Type or pick…"}
              onChange={(v) => setForm((f) => ({ ...f, [`category${i}_match`]: v }))} />
          </label>
        ))}
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Created from</span>
          <input type="date" value={form.created_from} onChange={set("created_from")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Created to</span>
          <input type="date" value={form.created_to} onChange={set("created_to")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Price basis</span>
          <select value={form.price_basis} onChange={set("price_basis")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold">
            <option value="mrp">MRP</option>
            <option value="selling_price">Selling price</option>
            <option value="cost_price">Cost price</option>
          </select>
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Price from</span>
          <input type="number" min="0" value={form.price_from} onChange={set("price_from")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Price to</span>
          <input type="number" min="0" value={form.price_to} onChange={set("price_to")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>

        <div className="col-span-2 sm:col-span-4 flex items-center gap-4 rounded-lg border border-slate-200 bg-white p-2.5">
          <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
            <input type="radio" checked={form.any_article} onChange={() => setForm((f) => ({ ...f, any_article: true }))} /> Any article (matches on the filters above only)
          </label>
          <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
            <input type="radio" checked={!form.any_article} onChange={() => setForm((f) => ({ ...f, any_article: false }))} /> Only these article codes/barcodes
          </label>
        </div>
        {!form.any_article && (
          <label className="text-xs col-span-2 sm:col-span-4">
            <span className="mb-1 block font-bold text-slate-500">Article codes / barcodes (comma or newline separated)</span>
            <div className="flex gap-1.5">
              <textarea value={form.article_codes} onChange={set("article_codes")} rows={2}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />
              <button type="button" onClick={() => setCameraOpen(true)} title="Scan barcodes with camera"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
                <FaCamera size={12} />
              </button>
            </div>
          </label>
        )}

        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Type</span>
          <select value={form.discount_type} onChange={set("discount_type")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold">
            <option value="percent">% off</option>
            <option value="flat">Flat ₹ off</option>
          </select>
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">{form.discount_type === "flat" ? "₹ off" : "% off"}</span>
          <input type="number" min="0" value={form.discount_value} onChange={set("discount_value")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Starts (optional)</span>
          <input type="date" value={form.starts_at} onChange={set("starts_at")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Ends (optional)</span>
          <input type="date" value={form.ends_at} onChange={set("ends_at")} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>

        <div className="col-span-2 sm:col-span-4">
          <span className="mb-1 block text-xs font-bold text-slate-500">Apply to</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setForm((f) => ({ ...f, store_ids: [] }))}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${form.store_ids.length === 0 ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
              All stores
            </button>
            {(stores || []).map((s) => (
              <button key={s.id} type="button"
                onClick={() => setForm((f) => ({ ...f, store_ids: f.store_ids.includes(s.id) ? f.store_ids.filter((x) => x !== s.id) : [...f.store_ids, s.id] }))}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${form.store_ids.includes(s.id) ? "border-indigo-400 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
                {s.name || s.code}
              </button>
            ))}
          </div>
        </div>
      </div>

      {preview && (
        <div className="mt-3 rounded-lg border border-blue-100 bg-blue-50 p-2.5 text-xs text-blue-900">
          <span className="font-bold">{fmtNum(preview.count)}</span> product(s)/variant(s) currently match this rule.
          {preview.sample.length > 0 && (
            <ul className="mt-1.5 max-h-32 space-y-0.5 overflow-auto">
              {preview.sample.map((s) => (
                <li key={s.barcode}>{s.product_name || s.barcode} — {s.barcode} · {fmtINR(s.mrp)}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-xs font-semibold text-rose-600">{error}</p>}

      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={runPreview} disabled={previewing}
          className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          {previewing ? "Checking…" : "Preview matches"}
        </button>
        <button type="button" onClick={save} disabled={saving}
          className="h-9 rounded-lg bg-[#2a78d6] px-4 text-xs font-bold text-white hover:bg-[#2367bd] disabled:opacity-50">
          {saving ? "Applying…" : initial?.id ? "Save changes" : "Create & apply"}
        </button>
      </div>

      {cameraOpen && (
        <BarcodeScanModal
          title="Scan barcodes to add to the list"
          continuous
          onDetected={onScanned}
          onClose={() => setCameraOpen(false)}
        />
      )}
    </div>
  );
}

function CsvImportPanel({ stores, onImported, onCancel }) {
  const [rows, setRows] = useState([]);
  const [parseError, setParseError] = useState("");
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState(null);
  const [storeIds, setStoreIds] = useState([]);

  const onFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(""); setResult(null);
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => setRows((res.data || []).map((r) => ({
        article_code: (r.article_code || r.barcode || r.sku || "").trim(),
        discount_type: (r.discount_type || "percent").trim().toLowerCase() === "flat" ? "flat" : "percent",
        discount_value: Number(r.discount_value || 0),
        starts_at: (r.starts_at || "").trim(),
        ends_at: (r.ends_at || "").trim(),
      }))),
      error: (err) => setParseError(err.message || "Could not read that file."),
    });
  };

  const validRows = rows.filter((r) => r.article_code && r.discount_value > 0);

  const runImport = async () => {
    if (validRows.length === 0) return;
    setImporting(true); setParseError("");
    try {
      const res = await postJSON("/api/discount-rules/import-csv", { name: "CSV import", rows: validRows, store_ids: storeIds });
      setResult(res);
      onImported();
    } catch (err) {
      setParseError(err.message || "Import failed.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-bold text-slate-800">Import discounts from CSV/Excel</p>
        <button type="button" onClick={onCancel} className="text-slate-400 hover:text-slate-600"><FaTimesCircle /></button>
      </div>
      <p className="mb-2 text-xs text-slate-600">
        Columns: <code>article_code</code> (barcode or SKU), <code>discount_type</code> (percent/flat), <code>discount_value</code>, <code>starts_at</code>, <code>ends_at</code> (both optional).
      </p>
      <input type="file" accept=".csv,.xlsx,.xls" onChange={onFile} className="mb-3 text-xs" />

      <div className="mb-3">
        <span className="mb-1 block text-xs font-bold text-slate-500">Apply to</span>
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
        <p className="mb-2 text-xs text-slate-600">{validRows.length} of {rows.length} row(s) look valid (have an article code and a discount value &gt; 0).</p>
      )}
      {parseError && <p className="mb-2 text-xs font-semibold text-rose-600">{parseError}</p>}
      {result && (
        <p className="mb-2 text-xs font-semibold" style={{ color: STATUS.good }}>
          Applied to {result.applied} article(s).{result.not_found.length > 0 ? ` ${result.not_found.length} not found: ${result.not_found.slice(0, 10).join(", ")}${result.not_found.length > 10 ? "…" : ""}` : ""}
        </p>
      )}

      <div className="flex justify-end">
        <button type="button" onClick={runImport} disabled={importing || validRows.length === 0}
          className="h-9 rounded-lg bg-[#2a78d6] px-4 text-xs font-bold text-white hover:bg-[#2367bd] disabled:opacity-50">
          {importing ? "Importing…" : `Apply to ${validRows.length} article(s)`}
        </button>
      </div>
    </div>
  );
}

export default function InventoryManagementDiscountManager() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [editingBarcode, setEditingBarcode] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);

  const [active, setActive] = useState(null);
  const [activeLoading, setActiveLoading] = useState(true);
  const [activeError, setActiveError] = useState("");

  const [stores, setStores] = useState([]);
  useEffect(() => {
    fetchReport("/api/products/discounts/stores").then((body) => setStores(body.data || [])).catch(() => {});
  }, []);

  const [mapping, setMapping] = useState({});
  useEffect(() => {
    fetchReport("/inventory/filter-tree").then((body) => setMapping(body.data || {})).catch(() => {});
  }, []);

  const [filterOptions, setFilterOptions] = useState({});
  useEffect(() => {
    fetchReport("/api/discount-rules/filter-options").then((body) => setFilterOptions(body.data || {})).catch(() => {});
  }, []);

  const [rules, setRules] = useState([]);
  const [rulesLoading, setRulesLoading] = useState(true);
  const [rulesError, setRulesError] = useState("");
  const [showRuleForm, setShowRuleForm] = useState(false);
  const [editingRule, setEditingRule] = useState(null);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState("");

  const loadRules = async () => {
    setRulesLoading(true); setRulesError("");
    try {
      const body = await fetchReport("/api/discount-rules");
      setRules(body.data || []);
    } catch (err) {
      setRulesError(err.message || "Could not load discount rules.");
    } finally {
      setRulesLoading(false);
    }
  };
  useEffect(() => { loadRules(); }, []);

  const onRuleSaved = () => { setShowRuleForm(false); setEditingRule(null); loadRules(); loadActive(); };

  const editRule = (r) => {
    setEditingRule({
      id: r.id, name: r.name, discount_type: r.discount_type, discount_value: String(r.discount_value ?? ""),
      starts_at: r.starts_at || "", ends_at: r.ends_at || "",
      division_match: r.division_match || "", section_match: r.section_match || "", department_match: r.department_match || "",
      brand_match: r.brand_match || "",
      category1_match: r.category1_match || "", category3_match: r.category3_match || "",
      category4_match: r.category4_match || "", category5_match: r.category5_match || "", category6_match: r.category6_match || "",
      created_from: r.created_from || "", created_to: r.created_to || "",
      price_basis: r.price_basis || "mrp", price_from: r.price_from ?? "", price_to: r.price_to ?? "",
      any_article: r.any_article ?? true, article_codes: (r.article_codes || []).join(", "),
      store_ids: r.store_ids || [],
    });
    setShowRuleForm(true);
  };
  const onCsvImported = () => { loadRules(); loadActive(); };

  const reapplyRule = async (id) => {
    setBusyRuleId(id);
    try {
      await postJSON(`/api/discount-rules/${id}/reapply`, {});
      await loadRules(); await loadActive();
    } catch (err) {
      setRulesError(err.message || "Could not reapply this rule.");
    } finally {
      setBusyRuleId("");
    }
  };

  const deleteRule = async (id) => {
    setBusyRuleId(id);
    try {
      await deleteJSON(`/api/discount-rules/${id}`);
      await loadRules(); await loadActive();
    } catch (err) {
      setRulesError(err.message || "Could not delete this rule.");
    } finally {
      setBusyRuleId("");
    }
  };

  const loadActive = async () => {
    setActiveLoading(true); setActiveError("");
    try {
      const body = await fetchReport("/api/products/discounts/active");
      setActive(body);
    } catch (err) {
      setActiveError(err.message || "Could not load active discounts.");
    } finally {
      setActiveLoading(false);
    }
  };

  useEffect(() => { loadActive(); }, []);

  const runSearch = async (e, overrideQuery) => {
    e.preventDefault();
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    setSearching(true); setSearchError(""); setResults([]);
    try {
      const body = await fetchReport(`/api/products/discounts/search?q=${encodeURIComponent(q)}`);
      setResults(body.data || []);
    } catch (err) {
      setSearchError(err.message || "Search failed.");
    } finally {
      setSearching(false);
    }
  };

  const onScanned = (text) => {
    setCameraOpen(false);
    setQuery(text);
    runSearch({ preventDefault: () => {} }, text);
  };

  const onSaved = () => {
    setEditingBarcode("");
    setResults((prev) => prev.map((r) => r.barcode === editingBarcode ? r : r));
    loadActive();
    runSearch({ preventDefault: () => {} });
  };

  const liveRows = active?.data || [];
  const pendingRows = active?.scheduled_or_expired || [];

  return (
    <div className="p-6">
      <ReportHeader
        icon={FaTags}
        title="Discount Manager"
        subtitle="Set a discount directly on a barcode or product — it's applied automatically the moment that barcode is scanned at POS, no manual entry needed at billing."
      />

      {isStoreScopedAdmin() && (
        <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          You're setting this for every store in your tenant, not just your own store — HQ has granted you tenant-wide Discount Manager access.
        </div>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="Live discounts right now" value={fmtNum(liveRows.length)} tone={liveRows.length ? "warning" : "default"} />
        <StatTile label="Scheduled / expired (not live)" value={fmtNum(pendingRows.length)} />
      </div>

      <SectionCard title="Find a product or barcode to discount" subtitle="Search by product name, SKU, or barcode.">
        <form onSubmit={runSearch} className="mb-4 flex gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Product name, SKU, or barcode…"
            className="h-10 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm" />
          <button type="button" onClick={() => setCameraOpen(true)} title="Scan barcode with camera"
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
            <FaCamera size={14} />
          </button>
          <button type="submit" disabled={searching} className="flex items-center gap-2 rounded-lg bg-[#2a78d6] px-4 text-sm font-bold text-white hover:bg-[#2367bd] disabled:opacity-50">
            <FaSearch size={12} /> Search
          </button>
        </form>

        {searchError && <div className="mb-3"><ErrorState message={searchError} /></div>}

        {results.length > 0 && (
          <div className="space-y-3">
            {results.map((r) => (
              editingBarcode === r.barcode ? (
                <DiscountForm key={r.barcode} item={r} stores={stores} onSaved={onSaved} onCancel={() => setEditingBarcode("")} />
              ) : (
                <div key={r.barcode} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-800">{r.product_name}</p>
                    <p className="text-xs text-slate-500">{r.barcode} · MRP {fmtINR(r.mrp)} · Selling price {fmtINR(r.selling_price)}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    {r.discount_enabled && (
                      <span className="rounded-full px-2 py-0.5 text-[10px] font-black text-white" style={{ background: STATUS.good }}>
                        {r.discount_type === "flat" ? `₹${r.discount_value} off` : `${r.discount_value}% off`}
                      </span>
                    )}
                    <button type="button" onClick={() => setEditingBarcode(r.barcode)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                      {r.discount_enabled ? "Edit discount" : "Set discount"}
                    </button>
                  </div>
                </div>
              )
            ))}
          </div>
        )}
        {!searching && results.length === 0 && query && !searchError && <EmptyState label="No matching product/barcode found." />}
      </SectionCard>

      <div className="mt-5">
        <SectionCard
          title="Discount rules"
          subtitle="Target a whole slice of the catalogue at once — by division/section/department, brand, creation date, price range, or an explicit article-code/CSV list — instead of editing one barcode at a time."
        >
          {!showRuleForm && !showCsvImport && (
            <div className="mb-4 flex gap-2">
              <button type="button" onClick={() => { setEditingRule(null); setShowRuleForm(true); }}
                className="flex items-center gap-2 rounded-lg bg-[#2a78d6] px-4 py-2 text-xs font-bold text-white hover:bg-[#2367bd]">
                <FaMagic size={12} /> New discount rule
              </button>
              <button type="button" onClick={() => setShowCsvImport(true)}
                className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
                <FaFileImport size={12} /> Import CSV/Excel
              </button>
            </div>
          )}

          {showRuleForm && (
            <div className="mb-4">
              <RuleForm stores={stores} mapping={mapping} filterOptions={filterOptions} initial={editingRule}
                onCreated={onRuleSaved} onCancel={() => { setShowRuleForm(false); setEditingRule(null); }} />
            </div>
          )}
          {showCsvImport && <div className="mb-4"><CsvImportPanel stores={stores} onImported={onCsvImported} onCancel={() => setShowCsvImport(false)} /></div>}

          {rulesError && <div className="mb-3"><ErrorState message={rulesError} /></div>}
          {rulesLoading ? <LoadingState /> : rules.length === 0 ? (
            <EmptyState label="No discount rules yet." />
          ) : (
            <div className="max-h-[360px] overflow-auto rounded-xl border border-slate-100">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left font-bold uppercase tracking-wide text-slate-500">
                  <tr>
                    {["Name", "Criteria", "Discount", "Matches", "Source", ""].map((h) => (
                      <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rules.map((r) => {
                    const criteria = [
                      r.division_match && `Division~${r.division_match}`,
                      r.section_match && `Section~${r.section_match}`,
                      r.department_match && `Dept~${r.department_match}`,
                      r.brand_match && `Brand~${r.brand_match}`,
                      ...[1, 3, 4, 5, 6].map((i) => r[`category${i}_match`] && `Cat${i}~${r[`category${i}_match`]}`),
                      (r.price_from || r.price_to) && `${r.price_basis} ${r.price_from || 0}-${r.price_to || "∞"}`,
                      !r.any_article && `${r.article_codes.length} code(s)`,
                    ].filter(Boolean).join(" · ") || "—";
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="max-w-[180px] truncate px-3 py-2 font-semibold text-slate-800">{r.name}</td>
                        <td className="max-w-[260px] truncate px-3 py-2 text-slate-500">{criteria}</td>
                        <td className="px-3 py-2 text-slate-600">{r.discount_type === "flat" ? `₹${r.discount_value} off` : `${r.discount_value}% off`}</td>
                        <td className="px-3 py-2 font-bold text-slate-700">{fmtNum(r.matched_count)}</td>
                        <td className="px-3 py-2 text-slate-500">{r.source === "csv_import" ? "CSV import" : "Rule"}</td>
                        <td className="px-3 py-2">
                          <div className="flex justify-end gap-1.5">
                            {r.source === "rule" && (
                              <button type="button" onClick={() => editRule(r)} disabled={busyRuleId === r.id}
                                title="Edit this rule's criteria/discount and reapply" className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                                Edit
                              </button>
                            )}
                            {r.source === "rule" && (
                              <button type="button" onClick={() => reapplyRule(r.id)} disabled={busyRuleId === r.id}
                                title="Re-run this rule's criteria" className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 disabled:opacity-50">
                                <FaSyncAlt size={11} />
                              </button>
                            )}
                            <button type="button" onClick={() => deleteRule(r.id)} disabled={busyRuleId === r.id}
                              title="Delete this rule and clear its discount" className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-50">
                              <FaTrash size={11} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      <div className="mt-5">
        {activeError && <div className="mb-4"><ErrorState message={activeError} /></div>}
        {activeLoading ? <LoadingState /> : (
          <SectionCard title="Currently live at POS" subtitle={`${fmtNum(liveRows.length)} barcode(s) — these are what's actually being billed right now`}>
            {liveRows.length ? (
              <div className="max-h-[420px] overflow-auto rounded-xl border border-slate-100">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-left font-bold uppercase tracking-wide text-slate-500">
                    <tr>
                      {["Product", "Barcode", "MRP", "Was", "Now", "Discount", "Ends"].map((h) => (
                        <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {liveRows.map((r) => (
                      <tr key={r.barcode} className="hover:bg-slate-50/70">
                        <td className="max-w-[220px] truncate px-3 py-2 font-semibold text-slate-800">{r.product_name || "—"}</td>
                        <td className="px-3 py-2 text-slate-500">{r.barcode}</td>
                        <td className="px-3 py-2 text-slate-500">{fmtINR(r.mrp)}</td>
                        <td className="px-3 py-2 text-slate-400 line-through">{fmtINR(r.base_price)}</td>
                        <td className="px-3 py-2 font-bold" style={{ color: STATUS.good }}>{fmtINR(r.discounted_price)}</td>
                        <td className="px-3 py-2 text-slate-600">{r.discount_type === "flat" ? `₹${r.discount_value} off` : `${r.discount_value}% off`}</td>
                        <td className="px-3 py-2 text-slate-500">{r.discount_ends_at || "No end date"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState label="No discount is currently live at POS." />}
          </SectionCard>
        )}
      </div>

      {pendingRows.length > 0 && (
        <div className="mt-5">
          <SectionCard title="Scheduled or expired" subtitle="Enabled, but not currently applying — either not started yet, or past its end date.">
            <div className="max-h-[300px] overflow-auto rounded-xl border border-slate-100">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left font-bold uppercase tracking-wide text-slate-500">
                  <tr>
                    {["Product", "Barcode", "Starts", "Ends"].map((h) => (
                      <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingRows.map((r) => (
                    <tr key={r.barcode} className="hover:bg-slate-50/70">
                      <td className="max-w-[220px] truncate px-3 py-2 font-semibold text-slate-800">{r.product_name || "—"}</td>
                      <td className="px-3 py-2 text-slate-500">{r.barcode}</td>
                      <td className="px-3 py-2 text-slate-500">{r.discount_starts_at || "—"}</td>
                      <td className="px-3 py-2 text-slate-500">{r.discount_ends_at || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {cameraOpen && (
        <BarcodeScanModal
          title="Scan barcode to find a product"
          onDetected={onScanned}
          onClose={() => setCameraOpen(false)}
        />
      )}
    </div>
  );
}
