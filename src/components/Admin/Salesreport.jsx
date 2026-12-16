import { API_BASE_URL as APP_API_URL } from "../../config/api.js";
import React, { useState, useEffect, useCallback } from "react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  FaFileExcel, FaFilePdf, FaSearch, FaFilter, FaSyncAlt, FaReceipt,
  FaUndo, FaChevronDown, FaChevronUp, FaRupeeSign,
  FaBoxOpen, FaUser, FaTimes, FaCalendarAlt,
} from "react-icons/fa";

const API_BASE = `${APP_API_URL}`;

function authHeaders() {
  const token = localStorage.getItem("admin_token") || localStorage.getItem("access_token") || localStorage.getItem("token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/* ─── Formatters ─── */
const fmtV = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtN = (n) => Number(n || 0).toLocaleString("en-IN");
const pad  = (n) => String(n).padStart(2, "0");

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function monthStartStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
}

/* ─── KPI pill ─── */
function StatPill({ label, value, color, bg }) {
  return (
    <div style={{ background: bg, border: `1px solid ${color}30`, borderRadius: 14, padding: "14px 18px", minWidth: 140 }}>
      <div style={{ fontSize: 10, fontWeight: 700, color, textTransform: "uppercase", letterSpacing: "0.8px", marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, color, fontFamily: "monospace" }}>{value}</div>
    </div>
  );
}

/* ─── Type badge ─── */
function TypeBadge({ type }) {
  return type === "return"
    ? <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, background: "#FEF2F2", color: "#DC2626", border: "1px solid #FECACA" }}><FaUndo style={{ fontSize: 9 }} /> Return</span>
    : <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, background: "#ECFDF5", color: "#059669", border: "1px solid #A7F3D0" }}><FaReceipt style={{ fontSize: 9 }} /> Sale</span>;
}

/* ─── Payment badge ─── */
function PayBadge({ method }) {
  const cfg = {
    Cash:  { bg: "#ECFDF5", color: "#059669", border: "#A7F3D0" },
    Card:  { bg: "#EEF2FF", color: "#6366F1", border: "#C7D2FE" },
    UPI:   { bg: "#FFFBEB", color: "#D97706", border: "#FDE68A" },
  }[method] || { bg: "#F1F5F9", color: "#475569", border: "#E2E8F0" };
  return (
    <span style={{ padding: "2px 8px", borderRadius: 20, fontSize: 11, fontWeight: 700, background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}` }}>
      {method}
    </span>
  );
}

/* ─── Bill Row (expandable) ─── */
function BillRow({ bill, idx, showStore, onVoided }) {
  const [open, setOpen] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const isReturn = bill.type === "return";
  const s        = bill.summary;
  // Mirrors the backend's own "today only" rule (void_bill, cashier_routes.py)
  // -- just for showing/hiding the button; the backend still enforces it
  // for real regardless of what this check decides.
  const isToday  = typeof bill.date === "string" && bill.date.slice(0, 10) === todayStr();
  const canVoidHere = isTrueHQAdmin() && bill.type === "sale" && isToday;

  const handleVoid = async (e) => {
    e.stopPropagation();
    const reason = window.prompt("Reason for voiding this bill (wrong customer, duplicate entry, billed by mistake, etc.):");
    if (!reason || !reason.trim()) return;
    if (!window.confirm(`Void bill ${bill.invoice_no}? Its stock will be put back and it will be removed from today's sales totals. This cannot be undone.`)) return;
    setVoiding(true);
    try {
      const res = await fetch(`${API_BASE}/cashier/bill/${encodeURIComponent(bill.invoice_no)}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Could not void this bill.");
      onVoided?.();
    } catch (err) {
      window.alert(err.message || "Could not void this bill.");
    } finally {
      setVoiding(false);
    }
  };

  return (
    <>
      <tr
        onClick={() => setOpen(o => !o)}
        style={{ cursor: "pointer", background: idx % 2 === 0 ? "#fff" : "#FAFAFA", borderBottom: "1px solid #F1F5F9" }}
        className="report-row"
      >
        <td style={{ padding: "12px 14px", fontFamily: "monospace", fontSize: 12, fontWeight: 700, color: isReturn ? "#DC2626" : "#6366F1", whiteSpace: "nowrap" }}>
          {bill.invoice_no}
        </td>
        <td style={{ padding: "12px 14px", whiteSpace: "nowrap" }}><TypeBadge type={bill.type} /></td>
        <td style={{ padding: "12px 14px", fontSize: 12, color: "#475569", whiteSpace: "nowrap" }}>{bill.date}</td>
        {showStore && (
          <td style={{ padding: "12px 14px", fontSize: 12, color: "#475569", whiteSpace: "nowrap" }}>{bill.store_name || "—"}</td>
        )}
        <td style={{ padding: "12px 14px", fontSize: 12, color: "#475569" }}>{bill.cashier_name || "—"}</td>
        <td style={{ padding: "12px 14px", fontSize: 12, color: "#475569" }}>{bill.customer_name || "Walking Customer"}</td>
        <td style={{ padding: "12px 14px", fontSize: 12, color: "#475569" }}>{bill.mobile || "—"}</td>
        <td style={{ padding: "12px 14px", whiteSpace: "nowrap" }}><PayBadge method={bill.payment_method} /></td>
        <td style={{ padding: "12px 14px", textAlign: "right", fontSize: 12, color: "#475569" }}>{fmtN(bill.items_count)}</td>
        <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontSize: 13, fontWeight: 700, color: "#94A3B8" }}>{fmtV(s.total_sale)}</td>
        <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontSize: 12, color: "#10B981" }}>{fmtV(s.total_gst)}</td>
        <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontSize: 14, fontWeight: 800, color: isReturn ? "#DC2626" : "#0F172A" }}>
          {isReturn ? "-" : ""}{fmtV(s.net_payable)}
        </td>
        <td style={{ padding: "12px 14px", textAlign: "center" }}>
          {open ? <FaChevronUp style={{ color: "#94A3B8", fontSize: 11 }} /> : <FaChevronDown style={{ color: "#94A3B8", fontSize: 11 }} />}
        </td>
      </tr>

      {/* Expanded line items */}
      {open && (
        <tr style={{ background: "#F8FAFC" }}>
          <td colSpan={showStore ? 13 : 12} style={{ padding: "0 14px 14px" }}>
            <div style={{ borderRadius: 12, border: "1px solid #E2E8F0", overflow: "hidden", marginTop: 8 }}>
              <table style={{ width: "100%", fontSize: 11, borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ background: "#F1F5F9" }}>
                    {["#","Barcode","SKU","Product","HSN","Qty","Rate","GST%","Taxable","CGST","SGST","Total","Division"].map(h => (
                      <th key={h} style={{ padding: "8px 10px", textAlign: h === "#" || ["Qty","Rate","GST%","Taxable","CGST","SGST","Total"].includes(h) ? "right" : "left", fontSize: 10, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.4px", whiteSpace: "nowrap" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bill.items.map((item, i) => (
                    <tr key={i} style={{ borderTop: "1px solid #F1F5F9" }}>
                      <td style={{ padding: "7px 10px", textAlign: "right", color: "#94A3B8", fontSize: 11 }}>{i + 1}</td>
                      <td style={{ padding: "7px 10px", fontFamily: "monospace", fontSize: 11, color: "#475569" }}>{item.barcode}</td>
                      <td style={{ padding: "7px 10px", fontFamily: "monospace", fontSize: 11, color: "#6366F1" }}>{item.sku || "—"}</td>
                      <td style={{ padding: "7px 10px", fontWeight: 600, color: "#0F172A", minWidth: 160 }}>{item.name}</td>
                      <td style={{ padding: "7px 10px", fontFamily: "monospace", fontSize: 11, color: "#94A3B8" }}>{item.hsn || "—"}</td>
                      <td style={{ padding: "7px 10px", textAlign: "right", fontWeight: 700 }}>{item.qty}</td>
                      <td style={{ padding: "7px 10px", textAlign: "right", fontFamily: "monospace" }}>{fmtV(item.price)}</td>
                      <td style={{ padding: "7px 10px", textAlign: "right" }}>{item.gst_rate}%</td>
                      <td style={{ padding: "7px 10px", textAlign: "right", fontFamily: "monospace" }}>{fmtV(item.taxable)}</td>
                      <td style={{ padding: "7px 10px", textAlign: "right", fontFamily: "monospace" }}>{fmtV(item.cgst)}</td>
                      <td style={{ padding: "7px 10px", textAlign: "right", fontFamily: "monospace" }}>{fmtV(item.sgst)}</td>
                      <td style={{ padding: "7px 10px", textAlign: "right", fontFamily: "monospace", fontWeight: 700 }}>{fmtV(item.total)}</td>
                      <td style={{ padding: "7px 10px", color: "#64748B", fontSize: 11 }}>{item.division || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Bill summary strip */}
            <div style={{ display: "flex", gap: 12, marginTop: 10, flexWrap: "wrap" }}>
              {[
                ["Total Sale",    fmtV(s.total_sale),    "#475569"],
                ["Savings",       fmtV(s.total_savings), "#059669"],
                ["CGST",          fmtV(s.cgst_amount),   "#6366F1"],
                ["SGST",          fmtV(s.sgst_amount),   "#6366F1"],
                ["Total GST",     fmtV(s.total_gst),     "#6366F1"],
                ["Round Off",     fmtV(s.round_off),     "#94A3B8"],
                ["Net Payable",   fmtV(s.net_payable),   isReturn ? "#DC2626" : "#0F172A"],
              ].map(([label, val, color]) => (
                <div key={label} style={{ background: "#fff", border: "1px solid #E2E8F0", borderRadius: 8, padding: "6px 12px", fontSize: 11 }}>
                  <div style={{ color: "#94A3B8", marginBottom: 2 }}>{label}</div>
                  <div style={{ fontFamily: "monospace", fontWeight: 700, color }}>{val}</div>
                </div>
              ))}
            </div>

            {canVoidHere && (
              <button
                type="button" onClick={handleVoid} disabled={voiding}
                style={{ marginTop: 10, border: "1px solid #FECACA", background: "#FEF2F2", color: "#DC2626", borderRadius: 8, padding: "8px 14px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}
              >
                {voiding ? "Voiding…" : "Void this bill (billed by mistake, not a real return)"}
              </button>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/* ─── By-store comparison table — HQ oversight, all stores at once ─── */
function StoreSummaryTable({ fromDate, toDate }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    setLoading(true); setError(null);
    const params = new URLSearchParams({ from_date: fromDate, to_date: toDate });
    fetch(`${API_BASE}/cashier/reports/by-store?${params}`, { headers: authHeaders() })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((json) => setRows(json.data || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [fromDate, toDate]);

  const totals = rows.reduce((acc, r) => ({
    sale_count: acc.sale_count + r.sale_count,
    items_sold: acc.items_sold + r.items_sold,
    gross_revenue: acc.gross_revenue + r.gross_revenue,
    net_revenue: acc.net_revenue + r.net_revenue,
  }), { sale_count: 0, items_sold: 0, gross_revenue: 0, net_revenue: 0 });

  return (
    <div style={{ background: "#fff", borderRadius: 16, border: "1px solid #F1F5F9", boxShadow: "0 2px 12px rgba(0,0,0,0.05)", overflow: "hidden" }}>
      {error && <div style={{ padding: 16, color: "#DC2626", fontSize: 13 }}>⚠ {error}</div>}
      {loading ? (
        <div style={{ padding: "60px 0", textAlign: "center", color: "#94A3B8" }}>
          <FaSyncAlt style={{ fontSize: 24, marginBottom: 10, animation: "spin 1s linear infinite", color: "#6366F1" }} />
          <div style={{ fontSize: 13 }}>Loading store comparison…</div>
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 700 }}>
            <thead>
              <tr style={{ background: "#F8FAFC", borderBottom: "2px solid #E2E8F0" }}>
                {["Store","Bills","Items Sold","Gross Revenue","Returns","Net Revenue"].map((h) => (
                  <th key={h} style={{ padding: "12px 14px", textAlign: h === "Store" ? "left" : "right", fontSize: 10, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.6px", whiteSpace: "nowrap" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.store_id || "unassigned"} style={{ background: i % 2 === 0 ? "#fff" : "#FAFAFA", borderBottom: "1px solid #F1F5F9" }}>
                  <td style={{ padding: "12px 14px", fontWeight: 700, color: "#0F172A" }}>{r.store_name}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace" }}>{fmtN(r.sale_count)}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace" }}>{fmtN(r.items_sold)}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", color: "#475569" }}>{fmtV(r.gross_revenue)}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", color: "#DC2626" }}>{r.return_count ? fmtV(r.return_amount) : "—"}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontWeight: 800, color: "#0F172A" }}>{fmtV(r.net_revenue)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={6} style={{ padding: "60px 0", textAlign: "center", color: "#94A3B8", fontSize: 13 }}>No sales in this date range.</td></tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr style={{ borderTop: "2px solid #E2E8F0", background: "#F8FAFC" }}>
                  <td style={{ padding: "12px 14px", fontWeight: 800, color: "#0F172A" }}>All stores</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontWeight: 800 }}>{fmtN(totals.sale_count)}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontWeight: 800 }}>{fmtN(totals.items_sold)}</td>
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontWeight: 800 }}>{fmtV(totals.gross_revenue)}</td>
                  <td />
                  <td style={{ padding: "12px 14px", textAlign: "right", fontFamily: "monospace", fontWeight: 800 }}>{fmtV(totals.net_revenue)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */
const isHQ = () => localStorage.getItem("admin_scope") === "hq";
// An HQ-scoped STAFF login also reads admin_scope "hq" now that those
// exist (store_id: null) -- but the backend's void-bill HQ bypass is
// deliberately a true-admin-only power (see cashier_routes.py's void_bill:
// `ctx.scope == "hq" and not ctx.get("is_staff")`), so the Void button
// here must only ever show for a real HQ admin, never an HQ-scoped staff
// login, or it would just 403 on click.
const isTrueHQAdmin = () => isHQ() && localStorage.getItem("auth_kind") !== "staff";

export default function SalesReport() {
  const showStoreColumn = isHQ();
  const [viewMode, setViewMode] = useState("bills"); // "bills" | "byStore"

  /* Filters */
  const [fromDate,      setFromDate]      = useState(monthStartStr());
  const [toDate,        setToDate]        = useState(todayStr());
  const [typeFilter,    setTypeFilter]    = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [cashierFilter, setCashierFilter] = useState("");
  const [searchQ,       setSearchQ]       = useState("");
  const [minAmt,        setMinAmt]        = useState("");
  const [maxAmt,        setMaxAmt]        = useState("");
  const [storeFilter,   setStoreFilter]   = useState("");
  const [stores,        setStores]        = useState([]);

  useEffect(() => {
    if (!showStoreColumn) return;
    fetch(`${API_BASE}/superadmin/stores/list`, { headers: authHeaders() })
      .then((r) => r.json())
      .then((json) => setStores(Array.isArray(json.stores) ? json.stores : []))
      .catch(() => {});
  }, [showStoreColumn]);

  /* Data */
  const [bills,       setBills]       = useState([]);
  const [stats,       setStats]       = useState(null);
  const [totalCount,  setTotalCount]  = useState(0);
  const [loading,     setLoading]     = useState(false);
  const [error,       setError]       = useState(null);
  const [exporting,   setExporting]   = useState(false);

  /* Pagination */
  const PAGE_SIZE = 50;
  const [skip,    setSkip]    = useState(0);

  const fetchData = useCallback(async (newSkip = 0) => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (fromDate)                              params.append("from_date",       fromDate);
      if (toDate)                                params.append("to_date",         toDate);
      if (typeFilter    !== "all")               params.append("type",            typeFilter);
      if (paymentFilter !== "all")               params.append("payment_method",  paymentFilter);
      if (cashierFilter.trim())                  params.append("cashier_name",    cashierFilter.trim());
      if (searchQ.trim())                        params.append("search",          searchQ.trim());
      if (minAmt !== "")                         params.append("min_amount",      minAmt);
      if (maxAmt !== "")                         params.append("max_amount",      maxAmt);
      if (storeFilter)                           params.append("store_id",        storeFilter);
      params.append("limit", PAGE_SIZE);
      params.append("skip",  newSkip);

      const res  = await fetch(`${API_BASE}/cashier/reports?${params}`, { headers: authHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setBills(json.data || []);
      setStats(json.stats || null);
      setTotalCount(json.total_count || 0);
      setSkip(newSkip);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [fromDate, toDate, typeFilter, paymentFilter, cashierFilter, searchQ, minAmt, maxAmt, storeFilter]);

  useEffect(() => { fetchData(0); }, [fetchData]);

  /* ── Excel Export ── */
  const handleExport = async (format) => {
    setExporting(true);
    try {
      const params = new URLSearchParams({ from_date: fromDate, to_date: toDate, limit: "200" });
      if (typeFilter !== "all") params.set("type", typeFilter);
      if (paymentFilter !== "all") params.set("payment_method", paymentFilter);
      if (cashierFilter.trim()) params.set("cashier_name", cashierFilter.trim());
      if (searchQ.trim()) params.set("search", searchQ.trim());
      if (minAmt !== "") params.set("min_amount", minAmt);
      if (maxAmt !== "") params.set("max_amount", maxAmt);
      if (storeFilter) params.set("store_id", storeFilter);
      let next = 0;
      const rows = [];
      do {
        params.set("skip", String(next));
        const res = await fetch(`${API_BASE}/cashier/reports/sales-detail?${params}`, { headers: authHeaders() });
        const json = await res.json();
        if (!res.ok) throw new Error(json.detail || `HTTP ${res.status}`);
        rows.push(...(json.data || []));
        next = json.next_skip;
      } while (next !== null);
      if (!rows.length) throw new Error("No bill lines match the selected filters.");
      const filename = `Sales_Detail_${fromDate}_to_${toDate}`;
      if (format === "excel") {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Sales Detail");
        XLSX.writeFile(wb, `${filename}.xlsx`);
      } else {
        const doc = new jsPDF({ orientation: "landscape", format: "a3" });
        const columns = Object.keys(rows[0]);
        doc.setFontSize(14);
        doc.text(`Sales Detail | ${fromDate} to ${toDate}`, 14, 14);
        autoTable(doc, {
          startY: 20,
          columns: columns.map(key => ({ header: key, dataKey: key })),
          body: rows,
          horizontalPageBreak: true,
          horizontalPageBreakRepeat: ["Bill No.", "Barcode"],
          styles: { fontSize: 7, cellPadding: 2, overflow: "linebreak", cellWidth: 27 },
          headStyles: { fillColor: [79, 70, 229] },
          margin: { top: 16, left: 10, right: 10 },
          didDrawPage: ({ pageNumber }) => {
            doc.setFontSize(8);
            doc.text(`Page ${pageNumber}`, doc.internal.pageSize.getWidth() - 25, doc.internal.pageSize.getHeight() - 6);
          },
        });
        doc.save(`${filename}.pdf`);
      }
    } catch (e) {
      setError(e.message || "Export failed.");
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const currentPage = Math.floor(skip / PAGE_SIZE) + 1;

  return (
    <div style={{ minHeight: "100%", background: "#F8FAFC", padding: "20px 24px", fontFamily: "'DM Sans', system-ui, sans-serif", color: "#0F172A" }}>
      <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />

      <style>{`
        * { box-sizing: border-box; }
        .report-row:hover { background: #F0F4FF !important; }
        .filter-input { height: 36px; border-radius: 9px; border: 1px solid #E2E8F0; padding: 0 12px; font-size: 13px; font-weight: 500; color: #475569; outline: none; background: #fff; width: 100%; }
        .filter-input:focus { border-color: #6366F1; box-shadow: 0 0 0 3px #6366F120; }
        .filter-select { height: 36px; border-radius: 9px; border: 1px solid #E2E8F0; padding: 0 12px; font-size: 13px; font-weight: 600; color: #475569; outline: none; background: #fff; cursor: pointer; }
        .filter-select:focus { border-color: #6366F1; }
        ::-webkit-scrollbar { width: 4px; height: 4px; }
        ::-webkit-scrollbar-thumb { background: #E2E8F0; border-radius: 4px; }
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>

      {/* ── Header ── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24, flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "#0F172A", letterSpacing: "-0.5px" }}>Sales Report</h1>
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "#94A3B8" }}>
            {viewMode === "bills" ? `${totalCount} records · click any row to expand line items` : "All stores compared side by side"}
          </p>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          {showStoreColumn && (
            <div style={{ display: "flex", borderRadius: 10, border: "1px solid #E2E8F0", overflow: "hidden" }}>
              <button onClick={() => setViewMode("bills")}
                style={{ height: 38, padding: "0 16px", border: "none", background: viewMode === "bills" ? "#6366F1" : "#fff", color: viewMode === "bills" ? "#fff" : "#475569", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                Bill List
              </button>
              <button onClick={() => setViewMode("byStore")}
                style={{ height: 38, padding: "0 16px", border: "none", background: viewMode === "byStore" ? "#6366F1" : "#fff", color: viewMode === "byStore" ? "#fff" : "#475569", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                By Store
              </button>
            </div>
          )}
          <button onClick={() => fetchData(0)} disabled={loading}
            style={{ height: 38, display: "flex", alignItems: "center", gap: 7, padding: "0 16px", borderRadius: 10, border: "1px solid #E2E8F0", background: "#fff", color: "#6366F1", fontSize: 12, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", opacity: loading ? 0.6 : 1 }}>
            <FaSyncAlt style={{ fontSize: 11, animation: loading ? "spin 1s linear infinite" : "none" }} /> Refresh
          </button>
          <button onClick={() => handleExport("excel")} disabled={exporting || loading || totalCount === 0}
            style={{ height: 38, display: "flex", alignItems: "center", gap: 8, padding: "0 20px", borderRadius: 10, border: "none", background: exporting ? "#A7F3D0" : "#059669", color: "#fff", fontSize: 13, fontWeight: 700, cursor: exporting || loading || totalCount === 0 ? "not-allowed" : "pointer", opacity: totalCount === 0 ? 0.5 : 1 }}>
            {exporting ? <FaSyncAlt style={{ fontSize: 11, animation: "spin 1s linear infinite" }} /> : <FaFileExcel />}
            {exporting ? "Exporting…" : `Export Excel (${fmtN(totalCount)} bills)`}
          </button>
          <button onClick={() => handleExport("pdf")} disabled={exporting || loading || totalCount === 0}
            style={{ height: 38, display: "flex", alignItems: "center", gap: 8, padding: "0 20px", borderRadius: 10, border: "none", background: "#b91c1c", color: "white", fontSize: 13, fontWeight: 700, cursor: "pointer", opacity: exporting || loading || totalCount === 0 ? 0.5 : 1 }}>
            <FaFilePdf /> Export PDF
          </button>
        </div>
      </div>

      {viewMode === "byStore" ? (
        <StoreSummaryTable fromDate={fromDate} toDate={toDate} />
      ) : (
      <>
      {/* ── Filters ── */}
      <div style={{ background: "#fff", borderRadius: 16, border: "1px solid #F1F5F9", boxShadow: "0 2px 12px rgba(0,0,0,0.05)", padding: "16px 20px", marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
          <FaFilter style={{ color: "#6366F1", fontSize: 13 }} />
          <span style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Filters</span>
          <button onClick={() => { setFromDate(monthStartStr()); setToDate(todayStr()); setTypeFilter("all"); setPaymentFilter("all"); setCashierFilter(""); setSearchQ(""); setMinAmt(""); setMaxAmt(""); setStoreFilter(""); }}
            style={{ marginLeft: "auto", fontSize: 11, color: "#94A3B8", background: "none", border: "none", cursor: "pointer", fontWeight: 700, display: "flex", alignItems: "center", gap: 4 }}>
            <FaTimes style={{ fontSize: 9 }} /> Reset
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 10 }}>
          {/* Date range */}
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>From Date</label>
            <div style={{ position: "relative" }}>
              <FaCalendarAlt style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#94A3B8", fontSize: 11, pointerEvents: "none" }} />
              <input type="date" className="filter-input" value={fromDate} onChange={e => setFromDate(e.target.value)} style={{ paddingLeft: 30 }} />
            </div>
          </div>
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>To Date</label>
            <div style={{ position: "relative" }}>
              <FaCalendarAlt style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#94A3B8", fontSize: 11, pointerEvents: "none" }} />
              <input type="date" className="filter-input" value={toDate} onChange={e => setToDate(e.target.value)} style={{ paddingLeft: 30 }} />
            </div>
          </div>

          {/* Type */}
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>Type</label>
            <select className="filter-select" style={{ width: "100%" }} value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
              <option value="all">All Types</option>
              <option value="sale">Sale Only</option>
              <option value="return">Return Only</option>
            </select>
          </div>

          {/* Payment */}
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>Payment</label>
            <select className="filter-select" style={{ width: "100%" }} value={paymentFilter} onChange={e => setPaymentFilter(e.target.value)}>
              <option value="all">All Methods</option>
              <option value="Cash">Cash</option>
              <option value="Card">Card</option>
              <option value="UPI">UPI</option>
            </select>
          </div>

          {/* Store / Branch — HQ only, since a store admin is already locked to their own store */}
          {showStoreColumn && (
            <div>
              <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>Store / Branch</label>
              <select className="filter-input" value={storeFilter} onChange={e => setStoreFilter(e.target.value)}>
                <option value="">All stores</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Cashier */}
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>Cashier</label>
            <div style={{ position: "relative" }}>
              <FaUser style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#94A3B8", fontSize: 11, pointerEvents: "none" }} />
              <input className="filter-input" placeholder="Cashier name" value={cashierFilter} onChange={e => setCashierFilter(e.target.value)} style={{ paddingLeft: 30 }} />
            </div>
          </div>

          {/* Search */}
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>Search</label>
            <div style={{ position: "relative" }}>
              <FaSearch style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#94A3B8", fontSize: 11, pointerEvents: "none" }} />
              <input className="filter-input" placeholder="Invoice / Customer / Mobile" value={searchQ} onChange={e => setSearchQ(e.target.value)} style={{ paddingLeft: 30 }} />
            </div>
          </div>

          {/* Min / Max amount */}
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>Min Amount (₹)</label>
            <div style={{ position: "relative" }}>
              <FaRupeeSign style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#94A3B8", fontSize: 11, pointerEvents: "none" }} />
              <input type="number" className="filter-input" placeholder="0" value={minAmt} onChange={e => setMinAmt(e.target.value)} style={{ paddingLeft: 28 }} />
            </div>
          </div>
          <div>
            <label style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.5px", display: "block", marginBottom: 5 }}>Max Amount (₹)</label>
            <div style={{ position: "relative" }}>
              <FaRupeeSign style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#94A3B8", fontSize: 11, pointerEvents: "none" }} />
              <input type="number" className="filter-input" placeholder="No limit" value={maxAmt} onChange={e => setMaxAmt(e.target.value)} style={{ paddingLeft: 28 }} />
            </div>
          </div>
        </div>
      </div>

      {/* ── Stats strip ── */}
      {stats && (
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 20 }}>
          <StatPill label="Net Revenue"   value={fmtV(stats.net_revenue)}   color="#6366F1" bg="#EEF2FF" />
          <StatPill label="Gross Sales"   value={fmtV(stats.gross_revenue)} color="#059669" bg="#ECFDF5" />
          <StatPill label="Returns"       value={fmtV(stats.return_amount)} color="#DC2626" bg="#FEF2F2" />
          <StatPill label="Total GST"     value={fmtV(stats.total_gst)}     color="#7C3AED" bg="#EDE9FE" />
          <StatPill label="Total Savings" value={fmtV(stats.total_savings)} color="#D97706" bg="#FFFBEB" />
          <StatPill label="Sale Bills"    value={fmtN(stats.sale_bills)}    color="#059669" bg="#ECFDF5" />
          <StatPill label="Return Bills"  value={fmtN(stats.return_bills)}  color="#DC2626" bg="#FEF2F2" />
          <StatPill label="Total Items"   value={fmtN(stats.total_items)}   color="#0891B2" bg="#ECFEFF" />
        </div>
      )}

      {error && (
        <div style={{ padding: "12px 16px", borderRadius: 10, background: "#FEF2F2", border: "1px solid #FECACA", color: "#DC2626", fontSize: 13, marginBottom: 16 }}>
          ⚠ {error}
        </div>
      )}

      {/* ── Table ── */}
      <div style={{ background: "#fff", borderRadius: 16, border: "1px solid #F1F5F9", boxShadow: "0 2px 12px rgba(0,0,0,0.05)", overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 1100 }}>
            <thead>
              <tr style={{ background: "#F8FAFC", borderBottom: "2px solid #E2E8F0" }}>
                {(showStoreColumn
                  ? ["Invoice No","Type","Date & Time","Store","Cashier","Customer","Mobile","Payment","Items","Sale Amt","GST","Net Payable",""]
                  : ["Invoice No","Type","Date & Time","Cashier","Customer","Mobile","Payment","Items","Sale Amt","GST","Net Payable",""]
                ).map((h, i) => (
                  <th key={i} style={{
                    padding: "12px 14px", textAlign: ["Items","Sale Amt","GST","Net Payable"].includes(h) ? "right" : "left",
                    fontSize: 10, fontWeight: 700, color: "#64748B", textTransform: "uppercase",
                    letterSpacing: "0.6px", whiteSpace: "nowrap",
                  }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={showStoreColumn ? 13 : 12} style={{ padding: "60px 0", textAlign: "center", color: "#94A3B8" }}>
                    <FaSyncAlt style={{ fontSize: 24, marginBottom: 10, animation: "spin 1s linear infinite", color: "#6366F1" }} />
                    <div style={{ fontSize: 13 }}>Loading report…</div>
                  </td>
                </tr>
              ) : bills.length === 0 ? (
                <tr>
                  <td colSpan={showStoreColumn ? 13 : 12} style={{ padding: "60px 0", textAlign: "center", color: "#94A3B8" }}>
                    <FaBoxOpen style={{ fontSize: 32, marginBottom: 10, opacity: 0.3 }} />
                    <div style={{ fontSize: 13 }}>No bills found for the selected filters</div>
                  </td>
                </tr>
              ) : (
                bills.map((bill, i) => <BillRow key={bill.id} bill={bill} idx={i} showStore={showStoreColumn} onVoided={() => fetchData(skip)} />)
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalCount > PAGE_SIZE && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 20px", borderTop: "1px solid #F1F5F9", background: "#FAFAFA" }}>
            <span style={{ fontSize: 12, color: "#64748B" }}>
              Showing {skip + 1}–{Math.min(skip + PAGE_SIZE, totalCount)} of {fmtN(totalCount)} bills
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={() => fetchData(Math.max(0, skip - PAGE_SIZE))} disabled={skip === 0 || loading}
                style={{ height: 32, padding: "0 14px", borderRadius: 8, border: "1px solid #E2E8F0", background: "#fff", color: "#475569", fontSize: 12, fontWeight: 700, cursor: skip === 0 ? "not-allowed" : "pointer", opacity: skip === 0 ? 0.4 : 1 }}>
                ← Prev
              </button>
              <span style={{ height: 32, display: "flex", alignItems: "center", padding: "0 12px", borderRadius: 8, background: "#EEF2FF", color: "#6366F1", fontSize: 12, fontWeight: 700 }}>
                {currentPage} / {totalPages}
              </span>
              <button onClick={() => fetchData(skip + PAGE_SIZE)} disabled={skip + PAGE_SIZE >= totalCount || loading}
                style={{ height: 32, padding: "0 14px", borderRadius: 8, border: "1px solid #E2E8F0", background: "#fff", color: "#475569", fontSize: 12, fontWeight: 700, cursor: skip + PAGE_SIZE >= totalCount ? "not-allowed" : "pointer", opacity: skip + PAGE_SIZE >= totalCount ? 0.4 : 1 }}>
                Next →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Footer note */}
      <div style={{ marginTop: 12, fontSize: 11, color: "#94A3B8", textAlign: "center" }}>
        Excel and PDF export bill-line details for the selected filters. Returns appear as negative values.
      </div>
      </>
      )}
    </div>
  );
}
