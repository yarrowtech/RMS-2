import { useEffect, useState } from "react";
import { FaTags, FaSearch, FaTimesCircle, FaCamera } from "react-icons/fa";
import { ReportHeader, StatTile, SectionCard, EmptyState, LoadingState, ErrorState } from "./reportKit.jsx";
import { API, getAdminToken, fetchReport, fmtINR, fmtNum, STATUS } from "./reportUtils.js";
import BarcodeScanModal from "../common/BarcodeScanModal";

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
