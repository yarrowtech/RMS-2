import { useEffect, useMemo, useState } from "react";
import { FaExclamationTriangle } from "react-icons/fa";
import { ReportHeader, StatTile, SectionCard, EmptyState, LoadingState, ErrorState, FilterSelect } from "./reportKit.jsx";
import { fetchReport, fmtNum, STATUS } from "./reportUtils.js";

// Flags barcodes that came up short across MULTIPLE separate posted stock
// takes -- a single short count is ordinary shrink/damage noise, but the
// same barcode repeatedly landing below system stock is the exact pattern
// a damaged/mis-scanned barcode leaves behind (its sales keep getting
// recorded against a different, similar product someone scans instead,
// so this one's stock never matches what was actually sold, count after
// count). Backend: GET /stock-take/variance-report (stock_take_routes.py).
const WINDOW_OPTIONS = ["90", "180", "365"];

export default function InventoryManagementStockVarianceTrend() {
  const [days, setDays] = useState("180");
  const [search, setSearch] = useState("");
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true); setError("");
      try {
        const body = await fetchReport(`/stock-take/variance-report?days=${days}`);
        if (!cancelled) setPayload(body);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load the variance report.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [days]);

  const rows = payload?.data || [];
  const filtered = useMemo(() => {
    if (!search.trim()) return rows;
    const q = search.trim().toLowerCase();
    return rows.filter((r) =>
      (r.product || "").toLowerCase().includes(q) ||
      (r.barcode || "").toLowerCase().includes(q) ||
      (r.sku || "").toLowerCase().includes(q)
    );
  }, [rows, search]);

  const worst = rows.length ? Math.min(...rows.map((r) => r.total_variance)) : 0;

  return (
    <div className="p-6">
      <ReportHeader
        icon={FaExclamationTriangle}
        title="Stock Variance Trend"
        subtitle="Barcodes that came up short across multiple stock takes — a repeating gap like this usually means mis-scans, damage, or theft, not one-off counting error."
      />

      <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
        <p className="mb-2 font-black uppercase tracking-wide text-amber-700">How to use this report</p>
        <ul className="list-disc space-y-1.5 pl-4">
          <li>A barcode only shows up here if it came up <strong>short in 2 or more separate posted Stock Take sessions</strong> — one short count is normal counting noise, a repeat is not.</li>
          <li>This report has nothing to show until a few Stock Take sessions have actually been counted and <strong>posted</strong> (Inventory → Stock Management → Stock Take). It reads that history; it doesn't create stock-take data itself.</li>
          <li>When a barcode is flagged: physically check that product's shelf barcode label — if it's torn, faded, or hard to scan, that's very likely why cashiers have been scanning a different, similar item instead. Reprint its label from Product List / Current Stock List / Store Stock ("Print barcode sticker") and reapply it immediately.</li>
          <li>Also glance at nearby/similar-looking products in the same division/section — if one of them shows unusually high sales relative to its own stock, that's the item absorbing the mis-scans.</li>
          <li>"Cumulative variance" is the total units short across all flagged sessions for that barcode — the more negative, the longer this has likely been happening unnoticed.</li>
        </ul>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Sessions considered" value={fmtNum(payload?.sessions_considered || 0)} sub={`Last ${days} days`} />
        <StatTile label="Flagged barcodes" value={fmtNum(rows.length)} tone={rows.length ? "warning" : "good"} />
        <StatTile label="Worst single-barcode variance" value={fmtNum(worst)} tone={worst < 0 ? "critical" : "default"} sub="units short, cumulative" />
      </div>

      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-3">
        <FilterSelect label="Lookback window (days)" value={days} onChange={setDays} options={WINDOW_OPTIONS} />
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Search</span>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Product, SKU, barcode…" className="h-9 w-64 rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
      </div>

      {error && <div className="mb-4"><ErrorState message={error} /></div>}

      {loading ? <LoadingState /> : (
        <SectionCard title="Chronic variance" subtitle={`${fmtNum(filtered.length)} barcode(s) — short in 2 or more separate posted stock takes`}>
          {filtered.length ? (
            <div className="max-h-[560px] overflow-auto rounded-xl border border-slate-100">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left font-bold uppercase tracking-wide text-slate-500">
                  <tr>
                    {["Product", "SKU", "Barcode", "Division / Section", "Times counted", "Short counts", "Cumulative variance", "Last short count"].map((h) => (
                      <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((r) => (
                    <tr key={r.barcode} className="hover:bg-slate-50/70">
                      <td className="max-w-[220px] truncate px-3 py-2 font-semibold text-slate-800">{r.product || "—"}</td>
                      <td className="px-3 py-2 text-slate-500">{r.sku || "—"}</td>
                      <td className="px-3 py-2 text-slate-500">{r.barcode}</td>
                      <td className="px-3 py-2 text-slate-500">{[r.division, r.section].filter(Boolean).join(" / ") || "—"}</td>
                      <td className="px-3 py-2 font-semibold text-slate-700">{fmtNum(r.times_counted)}</td>
                      <td className="px-3 py-2">
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-black text-white" style={{ background: STATUS.serious }}>
                          {r.negative_sessions}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-semibold" style={{ color: STATUS.critical }}>{fmtNum(r.total_variance)}</td>
                      <td className="px-3 py-2 text-slate-500">{r.last_variance_at ? new Date(r.last_variance_at).toLocaleDateString("en-IN") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState label="No barcode has come up short in 2 or more posted stock takes in this window — nothing chronic to flag." />}
        </SectionCard>
      )}
    </div>
  );
}
