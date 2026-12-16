import { API_BASE_URL as APP_API_URL } from "../../config/api.js";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import {
  FaBarcode, FaPlus, FaCheckCircle, FaTimesCircle, FaBan,
  FaClipboardCheck, FaSyncAlt, FaTrash, FaHistory, FaSearch, FaFileUpload,
  FaCamera, FaDownload, FaFileExcel,
} from "react-icons/fa";
import Papa from "papaparse";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import BarcodeScanModal from "../common/BarcodeScanModal";

const API_BASE = `${APP_API_URL}`;

const cn = (...a) => a.filter(Boolean).join(" ");

function authHeaders(extra = {}) {
  const token = localStorage.getItem("admin_token") || localStorage.getItem("access_token") || localStorage.getItem("token") || "";
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra };
}

async function api(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers: authHeaders({ "Content-Type": "application/json", ...(opts.headers || {}) }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Request failed");
  return data;
}

const INP = "w-full bg-slate-100 rounded-xl px-3 py-2.5 text-sm text-slate-900 border border-blue-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-200 outline-none placeholder:text-slate-400";

// A typeable, searchable dropdown -- types to filter `options`, click or
// Enter to pick one, blur closes it. Plain text is still allowed (these
// fields are an optional reference tag, not validated against the
// catalog), so it degrades gracefully to a free-text field if nothing
// matches what was typed.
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
        className={INP}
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
              className="block w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-blue-50"
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// A store-scoped login has a store_id cached locally; HQ never does (its
// sessions run against the central warehouse, store_id blank). Same check
// InventoryManagement.jsx's own getStoreContext() uses.
const isHQAdmin = () => !(localStorage.getItem("admin_store_id") || localStorage.getItem("store_id"));

export default function InventoryManagementStockTake() {
  const isHQ = isHQAdmin();
  const [sessions, setSessions] = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [lines, setLines] = useState([]);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [newScope, setNewScope] = useState({ division: "", section: "", department: "", note: "" });
  const [barcode, setBarcode] = useState("");
  const [scanError, setScanError] = useState("");
  const [posting, setPosting] = useState(false);
  const [mapping, setMapping] = useState({});
  const [productQuery, setProductQuery] = useState("");
  const [productResults, setProductResults] = useState([]);
  const [showProductResults, setShowProductResults] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importRows, setImportRows] = useState([]);
  const [importFileName, setImportFileName] = useState("");
  const [importParseError, setImportParseError] = useState("");
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const barcodeRef = useRef(null);
  const [cameraScanOpen, setCameraScanOpen] = useState(false);
  const productBoxRef = useRef(null);
  const [showNotCounted, setShowNotCounted] = useState(false);
  const [notCounted, setNotCounted] = useState(null);
  const [notCountedLoading, setNotCountedLoading] = useState(false);
  const [storeOptions, setStoreOptions] = useState([]);
  const [storeFilter, setStoreFilter] = useState("");
  const [tableFilter, setTableFilter] = useState({ division: "", section: "", department: "", q: "" });
  const [reconSession, setReconSession] = useState(null);
  const [reconData, setReconData] = useState(null);
  const [reconLoading, setReconLoading] = useState(false);
  const [reconError, setReconError] = useState("");
  const [reconFilter, setReconFilter] = useState("all");

  useEffect(() => {
    const onClickAway = (e) => { if (productBoxRef.current && !productBoxRef.current.contains(e.target)) setShowProductResults(false); };
    document.addEventListener("mousedown", onClickAway);
    return () => document.removeEventListener("mousedown", onClickAway);
  }, []);

  useEffect(() => {
    if (productQuery.trim().length < 2) { setProductResults([]); return; }
    const handle = setTimeout(() => {
      api(`/stock-take/search-products?q=${encodeURIComponent(productQuery.trim())}`)
        .then((d) => setProductResults(d.data || []))
        .catch(() => setProductResults([]));
    }, 300);
    return () => clearTimeout(handle);
  }, [productQuery]);

  useEffect(() => {
    api("/inventory/filter-tree").then((d) => setMapping(d.data || {})).catch(() => {});
  }, []);

  const divisionOptions = Object.keys(mapping).sort();
  const sectionOptions = newScope.division && mapping[newScope.division] ? Object.keys(mapping[newScope.division]).sort() : [];
  const departmentOptions = newScope.division && newScope.section && mapping[newScope.division]?.[newScope.section]
    ? [...mapping[newScope.division][newScope.section]].sort() : [];

  const loadSessions = useCallback(async () => {
    try {
      const qs = isHQ && storeFilter ? `?store_id=${encodeURIComponent(storeFilter)}` : "";
      const data = await api(`/stock-take/sessions${qs}`);
      setSessions(data.data || []);
    } catch { /* non-fatal */ }
  }, [isHQ, storeFilter]);

  useEffect(() => { loadSessions(); }, [loadSessions]);

  // HQ-only: lets the Recent Sessions list (which otherwise mixes every
  // store's sessions together) be narrowed to one store at a time.
  // /hq/stores returns stores nested with their branches; flattened here
  // since this filter just needs a flat id/name list, not the hierarchy.
  useEffect(() => {
    if (!isHQ) return;
    api("/hq/stores")
      .then((data) => {
        const flat = [];
        for (const s of data.data || []) {
          flat.push({ id: s.id, name: s.name });
          for (const b of s.branches || []) flat.push({ id: b.id, name: b.name });
        }
        setStoreOptions(flat);
      })
      .catch(() => {});
  }, [isHQ]);

  const openSession = sessions.find((s) => s.status === "open" && (!activeSession || s.id === activeSession.id));

  const loadDetail = useCallback(async (sessionId) => {
    setLoading(true);
    try {
      const data = await api(`/stock-take/sessions/${sessionId}`);
      setActiveSession(data.session);
      setLines(data.lines || []);
      setTableFilter({ division: "", section: "", department: "", q: "" });
      setNotCounted(null);
    } catch (e) {
      setScanError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Auto-resume is only for recovering an in-progress session after a page
  // refresh -- it must fire at most once. Without the ref guard, cancelling
  // (or posting) a session sets activeSession back to null, which re-runs
  // this effect; if any OTHER open session exists anywhere for this store
  // (a different division/section/department scope), it immediately grabs
  // that one back into view instead of returning to "start a new session" --
  // looking exactly like "cancel doesn't close it." Deliberately reopening
  // any session is already covered by the explicit per-row Resume button.
  const autoResumeAttempted = useRef(false);
  useEffect(() => {
    if (autoResumeAttempted.current || sessions.length === 0) return;
    autoResumeAttempted.current = true;
    if (openSession && !activeSession) loadDetail(openSession.id);
  }, [sessions, openSession, activeSession, loadDetail]);

  const startSession = async () => {
    setStarting(true);
    setScanError("");
    try {
      const data = await api("/stock-take/sessions", { method: "POST", body: JSON.stringify(newScope) });
      await loadSessions();
      await loadDetail(data.id);
      setNewScope({ division: "", section: "", department: "", note: "" });
    } catch (e) {
      setScanError(e.message);
    } finally {
      setStarting(false);
    }
  };

  const scanBarcode = async (bc) => {
    if (!activeSession || !bc.trim()) return;
    setScanError("");
    try {
      await api(`/stock-take/sessions/${activeSession.id}/scan`, { method: "POST", body: JSON.stringify({ barcode: bc.trim(), qty: 1 }) });
      await loadDetail(activeSession.id);
    } catch (e) {
      setScanError(e.message);
    } finally {
      barcodeRef.current?.focus();
    }
  };

  const scan = async (e) => {
    e?.preventDefault();
    const bc = barcode;
    setBarcode("");
    await scanBarcode(bc);
  };

  const pickProduct = async (product) => {
    setProductQuery("");
    setProductResults([]);
    setShowProductResults(false);
    await scanBarcode(product.barcode);
  };

  const updateCounted = async (line, value) => {
    const qty = Number(value);
    if (!Number.isFinite(qty) || qty < 0) return;
    try {
      await api(`/stock-take/sessions/${activeSession.id}/lines/${line.id}`, { method: "PATCH", body: JSON.stringify({ counted_qty: qty }) });
      // A store-scoped login never has l.system_qty at all (the backend
      // omits it -- see _serialize_line's is_hq flag), so there's nothing
      // to recompute a variance from here; only HQ ever sees/uses it.
      setLines((prev) => prev.map((l) => (l.id === line.id
        ? { ...l, counted_qty: qty, ...(isHQ ? { variance: Math.round((qty - l.system_qty) * 1000) / 1000 } : {}) }
        : l)));
    } catch (e) {
      setScanError(e.message);
    }
  };

  const removeLine = async (line) => {
    try {
      await api(`/stock-take/sessions/${activeSession.id}/lines/${line.id}`, { method: "DELETE" });
      setLines((prev) => prev.filter((l) => l.id !== line.id));
    } catch (e) {
      setScanError(e.message);
    }
  };

  const postSession = async () => {
    if (!activeSession) return;
    let warning = "";
    try {
      const data = await api(`/stock-take/sessions/${activeSession.id}/not-counted`);
      const left = (data.data || []).length;
      if (left > 0) warning = `\n\n${left} item(s) in scope haven't been counted yet — they'll be left untouched, not treated as zero. `;
    } catch { /* non-fatal -- if this check fails, still allow posting */ }
    if (!window.confirm(`Post this stock take?${warning}\n\nThis will create a Stock Adjustment for every line with a variance, and the session can't be edited afterward.`)) return;
    setPosting(true);
    try {
      const result = await api(`/stock-take/sessions/${activeSession.id}/post`, { method: "POST" });
      alert(isHQ ? `Posted — ${result.variance_count} variance line(s) adjusted.` : "Posted.");
      setActiveSession(null);
      setLines([]);
      await loadSessions();
    } catch (e) {
      setScanError(e.message);
    } finally {
      setPosting(false);
    }
  };

  const loadNotCounted = async () => {
    if (!activeSession) return;
    setShowNotCounted(true);
    setNotCountedLoading(true);
    try {
      const data = await api(`/stock-take/sessions/${activeSession.id}/not-counted`);
      setNotCounted(data.data || []);
    } catch (e) {
      setScanError(e.message);
      setNotCounted([]);
    } finally {
      setNotCountedLoading(false);
    }
  };

  // The working floor sheet -- a "blind count" document, deliberately
  // never includes system_qty/variance regardless of who downloads it
  // (HQ included). That's the whole point of a count sheet: the counter
  // writes down what they physically found without being able to see, or
  // be biased by, what the system already expects. Available any time a
  // session is open, to anyone counting it.
  const downloadCountSheet = (session, sessionLines) => {
    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const scopeLabel = [session.division, session.section, session.department].filter(Boolean).join(" / ") || "All items";
    doc.setFontSize(14);
    doc.text("Stock Take — Count Sheet", 40, 40);
    doc.setFontSize(10);
    doc.text(`${session.store_name || "HQ / Central"}  |  Scope: ${scopeLabel}`, 40, 58);
    doc.text(`Generated: ${new Date().toLocaleString("en-IN")}`, 40, 72);
    autoTable(doc, {
      startY: 88,
      head: [["Barcode", "Product", "Counted Qty"]],
      body: sessionLines.map((l) => [l.barcode, l.product || "—", String(l.counted_qty)]),
      styles: { fontSize: 9 },
      headStyles: { fillColor: [30, 64, 175], textColor: [255, 255, 255] },
    });
    doc.save(`stock-take-count-sheet_${session.id}.pdf`);
  };

  // Same blind count sheet as above, as an actual .xlsx instead of a PDF --
  // reuses the "xlsx" package already bundled for the CSV/Excel import
  // further down, so this adds no new dependency.
  const downloadCountSheetExcel = async (session, sessionLines) => {
    const XLSX = await import("xlsx");
    const sheet = XLSX.utils.json_to_sheet(
      sessionLines.map((l) => ({ Barcode: l.barcode, Product: l.product || "", "Counted Qty": l.counted_qty }))
    );
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Count Sheet");
    XLSX.writeFile(workbook, `stock-take-count-sheet_${session.id}.xlsx`);
  };

  // The final audit record -- HQ only, only once a session is posted
  // (before that, "variance" is a moving, unposted number -- nothing has
  // actually been adjusted in real stock yet). Fetches the session fresh
  // rather than relying on in-memory state, since a posted session is no
  // longer the "active" one on screen by the time this is downloaded from
  // the Recent Sessions list.
  const downloadReconciliationReport = async (sessionSummary) => {
    try {
      const data = await api(`/stock-take/sessions/${sessionSummary.id}`);
      const { session, lines: sessionLines } = data;
      const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
      const scopeLabel = [session.division, session.section, session.department].filter(Boolean).join(" / ") || "All items";
      doc.setFontSize(14);
      doc.text("Stock Take — Reconciliation Report", 40, 40);
      doc.setFontSize(10);
      doc.text(`${session.store_name || "HQ / Central"}  |  Scope: ${scopeLabel}`, 40, 58);
      doc.text(`Posted: ${session.posted_at ? new Date(session.posted_at).toLocaleString("en-IN") : "—"}  |  Adjustment ref: STOCKTAKE-${session.id}`, 40, 72);
      doc.text(`Lines counted: ${session.line_count}  |  Lines with variance: ${session.variance_count ?? "—"}`, 40, 86);
      autoTable(doc, {
        startY: 100,
        head: [["Barcode", "Product", "System Qty", "Counted Qty", "Variance"]],
        body: sessionLines.map((l) => [
          l.barcode, l.product || "—",
          String(l.system_qty ?? "—"), String(l.counted_qty),
          l.variance > 0 ? `+${l.variance}` : String(l.variance ?? "—"),
        ]),
        styles: { fontSize: 9 },
        headStyles: { fillColor: [185, 28, 28], textColor: [255, 255, 255] },
      });
      doc.save(`stock-take-reconciliation_${session.id}.pdf`);
    } catch (e) {
      setScanError(e.message);
    }
  };

  // Same reconciliation data as above, as an .xlsx -- useful for whoever
  // wants to pivot/filter the variance list in a spreadsheet instead of
  // reading a fixed PDF layout.
  const downloadReconciliationExcel = async (sessionSummary) => {
    try {
      const data = await api(`/stock-take/sessions/${sessionSummary.id}`);
      const { session, lines: sessionLines } = data;
      const XLSX = await import("xlsx");
      const sheet = XLSX.utils.json_to_sheet(
        sessionLines.map((l) => ({
          Barcode: l.barcode, Product: l.product || "",
          "System Qty": l.system_qty ?? "", "Counted Qty": l.counted_qty,
          Variance: l.variance ?? "",
        }))
      );
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, "Reconciliation");
      XLSX.writeFile(workbook, `stock-take-reconciliation_${session.id}.xlsx`);
    } catch (e) {
      setScanError(e.message);
    }
  };

  const openReconciliation = async (sessionSummary) => {
    setReconSession(sessionSummary);
    setReconData(null);
    setReconError("");
    setReconFilter("all");
    setReconLoading(true);
    try {
      const data = await api(`/stock-take/sessions/${sessionSummary.id}/reconciliation`);
      setReconData(data);
    } catch (e) {
      setReconError(e.message);
    } finally {
      setReconLoading(false);
    }
  };

  const cancelSession = async () => {
    if (!activeSession) return;
    if (!window.confirm("Cancel this stock take? Nothing counted so far will be applied to stock.")) return;
    try {
      await api(`/stock-take/sessions/${activeSession.id}/cancel`, { method: "POST" });
      setActiveSession(null);
      setLines([]);
      await loadSessions();
    } catch (e) {
      setScanError(e.message);
    }
  };

  const deleteSession = async (session) => {
    if (session.status === "posted") return;
    if (!window.confirm(`Delete this ${session.status} stock take? This removes the session and its counted lines -- it cannot be undone.`)) return;
    try {
      await api(`/stock-take/sessions/${session.id}`, { method: "DELETE" });
      if (activeSession?.id === session.id) { setActiveSession(null); setLines([]); }
      await loadSessions();
    } catch (e) {
      setScanError(e.message);
    }
  };

  const normaliseImportRow = (raw) => {
    const get = (...keys) => {
      for (const k of keys) {
        const hit = Object.keys(raw).find((rk) => rk.trim().toLowerCase() === k);
        if (hit && String(raw[hit] ?? "").trim() !== "") return String(raw[hit]).trim();
      }
      return "";
    };
    return {
      barcode: get("barcode", "barcode_number"),
      counted_qty: get("counted_qty", "counted qty", "count", "qty", "quantity"),
    };
  };

  const handleImportFile = async (file) => {
    setImportParseError("");
    setImportResult(null);
    setImportFileName(file.name);

    if (/\.xlsx?$/i.test(file.name)) {
      try {
        const XLSX = await import("xlsx");
        const buf = await file.arrayBuffer();
        const workbook = XLSX.read(buf, { type: "array" });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const sheetRows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
        setImportRows(sheetRows.map((row) => {
          const raw = {};
          Object.entries(row).forEach(([header, value]) => { raw[String(header).trim()] = String(value ?? "").trim(); });
          return normaliseImportRow(raw);
        }));
      } catch (err) {
        setImportParseError(err.message || "Could not read that Excel file.");
      }
      return;
    }

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => setImportRows((res.data || []).map(normaliseImportRow)),
      error: (err) => setImportParseError(err.message || "Could not read that file."),
    });
  };

  const rowIssue = (row) => {
    if (!row.barcode) return "Missing barcode";
    if (row.counted_qty === "" || Number.isNaN(Number(row.counted_qty)) || Number(row.counted_qty) < 0) return "Missing/invalid counted qty";
    return "";
  };
  const validImportRows = importRows.filter((r) => !rowIssue(r));
  const invalidImportRows = importRows.filter((r) => rowIssue(r));

  const runImport = async () => {
    if (!activeSession || validImportRows.length === 0) return;
    setImporting(true);
    try {
      const result = await api(`/stock-take/sessions/${activeSession.id}/import`, {
        method: "POST",
        body: JSON.stringify({ rows: validImportRows.map((r) => ({ barcode: r.barcode, counted_qty: Number(r.counted_qty) })) }),
      });
      setImportResult(result);
      await loadDetail(activeSession.id);
    } catch (e) {
      setImportParseError(e.message);
    } finally {
      setImporting(false);
    }
  };

  const closeImport = () => {
    setShowImport(false);
    setImportRows([]);
    setImportFileName("");
    setImportParseError("");
    setImportResult(null);
  };

  const varianceCount = lines.filter((l) => Math.abs(l.variance) > 0.0001).length;

  // Pure client-side filter/search over the lines already loaded for this
  // session -- doesn't call the backend, doesn't touch what's scanned or
  // stored, just narrows what's shown in the table below.
  const lineDivisionOptions = [...new Set(lines.map((l) => l.division).filter(Boolean))].sort();
  const lineSectionOptions = [...new Set(lines.filter((l) => !tableFilter.division || l.division === tableFilter.division).map((l) => l.section).filter(Boolean))].sort();
  const lineDepartmentOptions = [...new Set(lines.filter((l) => (!tableFilter.division || l.division === tableFilter.division) && (!tableFilter.section || l.section === tableFilter.section)).map((l) => l.department).filter(Boolean))].sort();

  const filteredLines = lines.filter((l) => {
    if (tableFilter.division && l.division !== tableFilter.division) return false;
    if (tableFilter.section && l.section !== tableFilter.section) return false;
    if (tableFilter.department && l.department !== tableFilter.department) return false;
    if (tableFilter.q) {
      const q = tableFilter.q.trim().toLowerCase();
      if (!(l.barcode || "").toLowerCase().includes(q) && !(l.product || "").toLowerCase().includes(q)) return false;
    }
    return true;
  });

  // Who scanned most recently and how long ago -- a visible nudge for a
  // second device to check with others before posting, since posting is
  // instant and closes the session for everyone regardless of who's still
  // mid-count. Not a lock, just a signal.
  const lastScanned = lines.reduce((latest, l) => {
    if (!l.counted_at) return latest;
    const t = new Date(l.counted_at).getTime();
    if (!latest || t > latest.t) return { t, by: l.counted_by };
    return latest;
  }, null);
  const lastScannedDisplay = lastScanned ? {
    by: lastScanned.by,
    when: (() => {
      const secs = Math.max(0, Math.round((Date.now() - lastScanned.t) / 1000));
      if (secs < 60) return "just now";
      if (secs < 3600) return `${Math.round(secs / 60)} min ago`;
      if (secs < 86400) return `${Math.round(secs / 3600)} hr ago`;
      return new Date(lastScanned.t).toLocaleString("en-IN");
    })(),
  } : null;

  const totalCountedUnits = lines.reduce((sum, l) => sum + (Number(l.counted_qty) || 0), 0);
  // Units, not currency -- lines carry no per-item price, only system_qty/counted_qty.
  const netVarianceUnits = isHQ ? lines.reduce((sum, l) => sum + (Number(l.variance) || 0), 0) : 0;

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-cyan-500 flex items-center justify-center text-white">
          <FaClipboardCheck />
        </div>
        <div>
          <h1 className="text-xl font-black text-slate-900">Stock Take</h1>
          <p className="text-xs text-slate-500">Count physical stock, compare against the system, and post only what's actually different.</p>
        </div>
      </div>

      {!activeSession && (
        <div className="rounded-2xl border border-blue-200 bg-white p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-700">Start a new count</h2>
          <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs text-blue-900 space-y-1">
            <p className="font-bold">How this works</p>
            <p>• <b>Division/Section/Department (optional):</b> narrow this session to one slice of the catalog so a count can be split into batches instead of the whole store at once. Once set, scanning or importing an item from a <i>different</i> division/section/department is rejected — it belongs to a different count, not left in this one by mistake. Leave all three blank to count anything, no restriction.</p>
            <p>• <b>Scanning:</b> use a hardware scanner / type + Enter in the barcode field, the product-search box, or the <FaCamera className="inline -mt-0.5" /> camera button to scan with a phone/laptop camera — all three feed the same count.</p>
            <p>• <b>Shared logins:</b> if more than one person counts under the same login from different devices at once, counts add up safely and never overwrite each other.</p>
            <p>• <b>Posting:</b> nothing touches real stock while counting — only the computed variance (counted vs. system quantity) is applied, and only once you hit Post. Cancel instead to discard the whole session with no effect on stock.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <SearchableSelect
              placeholder="Division (optional)"
              value={newScope.division}
              options={divisionOptions}
              onChange={(v) => setNewScope((s) => ({ ...s, division: v, section: "", department: "" }))}
            />
            <SearchableSelect
              placeholder={newScope.division ? "Section (optional)" : "Division first"}
              value={newScope.section}
              options={sectionOptions}
              disabled={!newScope.division}
              onChange={(v) => setNewScope((s) => ({ ...s, section: v, department: "" }))}
            />
            <SearchableSelect
              placeholder={newScope.section ? "Department (optional)" : "Section first"}
              value={newScope.department}
              options={departmentOptions}
              disabled={!newScope.section}
              onChange={(v) => setNewScope((s) => ({ ...s, department: v }))}
            />
          </div>
          <input className={INP} placeholder="Note (optional)" value={newScope.note} onChange={(e) => setNewScope((s) => ({ ...s, note: e.target.value }))} />
          <button
            onClick={startSession}
            disabled={starting}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 transition disabled:opacity-60"
          >
            <FaPlus /> {starting ? "Starting…" : "Start Stock Take"}
          </button>

          {(sessions.length > 0 || (isHQ && storeFilter)) && (
            <div className="pt-3 border-t border-slate-100">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5"><FaHistory /> Recent sessions</p>
                {isHQ && storeOptions.length > 0 && (
                  <select
                    value={storeFilter}
                    onChange={(e) => setStoreFilter(e.target.value)}
                    className="text-xs font-bold rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600 outline-none focus:border-blue-400"
                  >
                    <option value="">All stores</option>
                    {storeOptions.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                )}
              </div>
              {sessions.length === 0 && <p className="text-xs text-slate-400 italic">No sessions for this store yet.</p>}
              <div className="space-y-1.5">
                {sessions.slice(0, 8).map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 text-xs bg-slate-50 rounded-lg px-3 py-2">
                    <span className="text-slate-600 min-w-0">
                      <span className="font-bold text-slate-700">{s.store_name || "HQ / Central"}</span>
                      {" — "}
                      {[s.division, s.section, s.department].filter(Boolean).join(" / ") || "All items"} — {s.line_count} item(s) counted
                      {isHQ && s.status === "posted" && `, ${s.variance_count} adjusted`}
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className={cn(
                        "font-bold px-2 py-0.5 rounded-full",
                        s.status === "open" ? "bg-amber-100 text-amber-700"
                          : s.status === "posted" ? "bg-emerald-100 text-emerald-700"
                            : "bg-slate-200 text-slate-500"
                      )}>
                        {s.status}
                      </span>
                      {s.status === "open" && (
                        <button onClick={() => loadDetail(s.id)} className="text-blue-600 hover:text-blue-800 font-bold" title="Resume">
                          Resume
                        </button>
                      )}
                      {isHQ && s.status === "posted" && (
                        <button onClick={() => openReconciliation(s)} className="text-indigo-600 hover:text-indigo-800 font-bold" title="View reconciliation: added / discarded / Data Hub vs live">
                          View
                        </button>
                      )}
                      {isHQ && s.status === "posted" && (
                        <button onClick={() => downloadReconciliationReport(s)} className="text-rose-600 hover:text-rose-800 font-bold" title="Download reconciliation report (PDF)">
                          Report
                        </button>
                      )}
                      {isHQ && s.status === "posted" && (
                        <button onClick={() => downloadReconciliationExcel(s)} className="text-emerald-600 hover:text-emerald-800 font-bold inline-flex items-center gap-1" title="Download reconciliation report (Excel)">
                          <FaFileExcel size={11} /> Excel
                        </button>
                      )}
                      {s.status !== "posted" && (
                        <button onClick={() => deleteSession(s)} className="text-slate-300 hover:text-rose-500 transition" title="Delete">
                          <FaTrash />
                        </button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeSession && (
        <>
          <div className="rounded-2xl border border-blue-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <p className="text-sm font-bold text-slate-800">
                  Counting: {[activeSession.division, activeSession.section, activeSession.department].filter(Boolean).join(" / ") || "All items"}
                </p>
                {activeSession.note && <p className="text-xs text-slate-500">{activeSession.note}</p>}
                {lastScannedDisplay && (
                  <p className="text-xs text-slate-400">
                    Last scanned by <b className="text-slate-500">{lastScannedDisplay.by || "someone"}</b> — {lastScannedDisplay.when}
                    {" "}· if another device is still counting, check before posting.
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveSession(null)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 transition"
                  title="Back to the sessions list — this count stays open, nothing is lost"
                >
                  ← Sessions
                </button>
                <button
                  onClick={() => downloadCountSheet(activeSession, lines)}
                  disabled={lines.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 text-emerald-700 text-xs font-bold hover:bg-emerald-50 transition disabled:opacity-50"
                  title="Blind count sheet (PDF) — barcode, product, counted qty only, no system quantity"
                >
                  <FaDownload /> Count Sheet
                </button>
                <button
                  onClick={() => downloadCountSheetExcel(activeSession, lines)}
                  disabled={lines.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 text-emerald-700 text-xs font-bold hover:bg-emerald-50 transition disabled:opacity-50"
                  title="Blind count sheet (Excel) — barcode, product, counted qty only, no system quantity"
                >
                  <FaFileExcel /> Excel
                </button>
                <button onClick={loadNotCounted} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-200 text-amber-700 text-xs font-bold hover:bg-amber-50 transition">
                  <FaSearch /> Not Counted
                </button>
                <button onClick={() => setShowImport(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-blue-200 text-blue-600 text-xs font-bold hover:bg-blue-50 transition">
                  <FaFileUpload /> Import CSV
                </button>
                <button onClick={cancelSession} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 text-rose-600 text-xs font-bold hover:bg-rose-50 transition">
                  <FaBan /> Cancel
                </button>
                <button
                  onClick={postSession}
                  disabled={posting || lines.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition disabled:opacity-60"
                >
                  <FaCheckCircle /> {posting ? "Posting…" : isHQ ? `Post (${varianceCount} variance${varianceCount !== 1 ? "s" : ""})` : "Post count"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <form onSubmit={scan} className="flex items-center gap-2">
                <FaBarcode className="text-slate-400 shrink-0" />
                <input
                  ref={barcodeRef}
                  autoFocus
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  placeholder="Scan or type a barcode and press Enter — each scan adds 1 unit"
                  className={INP}
                />
                <button
                  type="button"
                  onClick={() => setCameraScanOpen(true)}
                  title="Scan with camera"
                  className="inline-flex items-center justify-center shrink-0 w-10 h-10 rounded-xl border border-blue-400 text-blue-600 hover:bg-blue-50 transition"
                >
                  <FaCamera />
                </button>
              </form>

              <div className="relative" ref={productBoxRef}>
                <div className="flex items-center gap-2">
                  <FaSearch className="text-slate-400 shrink-0" />
                  <input
                    value={productQuery}
                    onChange={(e) => { setProductQuery(e.target.value); setShowProductResults(true); }}
                    onFocus={() => setShowProductResults(true)}
                    placeholder="...or find a product by name/SKU when the barcode isn't handy"
                    className={INP}
                  />
                </div>
                {showProductResults && productResults.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full max-h-52 overflow-y-auto rounded-xl border border-blue-200 bg-white shadow-lg">
                    {productResults.map((p) => (
                      <button
                        key={p.barcode}
                        type="button"
                        onMouseDown={(e) => { e.preventDefault(); pickProduct(p); }}
                        className="block w-full text-left px-3 py-2 text-sm hover:bg-blue-50"
                      >
                        <span className="font-semibold text-slate-800">{p.name || p.barcode}</span>
                        <span className="ml-2 text-xs text-slate-400 font-mono">{p.barcode}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {scanError && <p className="text-xs font-bold text-rose-600 flex items-center gap-1.5"><FaTimesCircle /> {scanError}</p>}
          </div>

          <div className="rounded-2xl border border-blue-200 bg-white p-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 px-3 py-2">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Lines scanned</p>
                <p className="text-lg font-black text-slate-800">{lines.length}</p>
              </div>
              <div className="rounded-xl bg-slate-50 px-3 py-2">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total counted units</p>
                <p className="text-lg font-black text-slate-800">{totalCountedUnits}</p>
              </div>
              {isHQ && (
                <div className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Lines with variance</p>
                  <p className="text-lg font-black text-slate-800">{varianceCount}</p>
                </div>
              )}
              {isHQ && (
                <div className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Net variance (units)</p>
                  <p className={cn("text-lg font-black", netVarianceUnits > 0 ? "text-emerald-600" : netVarianceUnits < 0 ? "text-rose-600" : "text-slate-800")}>
                    {netVarianceUnits > 0 ? `+${netVarianceUnits}` : netVarianceUnits}
                  </p>
                </div>
              )}
              <button
                onClick={loadNotCounted}
                className="rounded-xl bg-amber-50 px-3 py-2 text-left hover:bg-amber-100 transition"
                title="Items this location has stock of that haven't been scanned/imported yet"
              >
                <p className="text-[10px] font-bold text-amber-500 uppercase tracking-wider">Not counted yet</p>
                <p className="text-lg font-black text-amber-700">{notCounted ? notCounted.length : "check"}</p>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-blue-200 bg-white p-4">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <SearchableSelect
                placeholder="Filter: Division"
                value={tableFilter.division}
                options={lineDivisionOptions}
                onChange={(v) => setTableFilter((f) => ({ ...f, division: v, section: "", department: "" }))}
              />
              <SearchableSelect
                placeholder={tableFilter.division ? "Filter: Section" : "Any section"}
                value={tableFilter.section}
                options={lineSectionOptions}
                onChange={(v) => setTableFilter((f) => ({ ...f, section: v, department: "" }))}
              />
              <SearchableSelect
                placeholder={tableFilter.section ? "Filter: Department" : "Any department"}
                value={tableFilter.department}
                options={lineDepartmentOptions}
                onChange={(v) => setTableFilter((f) => ({ ...f, department: v }))}
              />
              <div className="flex items-center gap-2">
                <FaSearch className="text-slate-400 shrink-0" />
                <input
                  value={tableFilter.q}
                  onChange={(e) => setTableFilter((f) => ({ ...f, q: e.target.value }))}
                  placeholder="Search barcode or product…"
                  className={INP}
                />
              </div>
            </div>
            {(tableFilter.division || tableFilter.section || tableFilter.department || tableFilter.q) && (
              <p className="mt-2 text-xs text-slate-500">
                Showing {filteredLines.length} of {lines.length} line(s).{" "}
                <button onClick={() => setTableFilter({ division: "", section: "", department: "", q: "" })} className="font-bold text-blue-600 hover:text-blue-800">
                  Clear filters
                </button>
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-blue-200 bg-white overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-xs font-bold text-slate-500 uppercase tracking-wider">
                  <th className="text-left px-4 py-3">Barcode</th>
                  <th className="text-left px-4 py-3">Product</th>
                  {isHQ && <th className="text-right px-4 py-3">System Qty</th>}
                  <th className="text-right px-4 py-3">Counted Qty</th>
                  {isHQ && <th className="text-right px-4 py-3">Variance</th>}
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={isHQ ? 6 : 4} className="text-center py-8 text-slate-400">Loading…</td></tr>
                ) : lines.length === 0 ? (
                  <tr><td colSpan={isHQ ? 6 : 4} className="text-center py-8 text-slate-400">Scan the first item to begin counting.</td></tr>
                ) : filteredLines.length === 0 ? (
                  <tr><td colSpan={isHQ ? 6 : 4} className="text-center py-8 text-slate-400">No scanned lines match this filter.</td></tr>
                ) : filteredLines.map((l) => (
                  <tr key={l.id} className="border-t border-slate-100">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{l.barcode}</td>
                    <td className="px-4 py-2.5 text-slate-800">{l.product || "—"}</td>
                    {isHQ && <td className="px-4 py-2.5 text-right text-slate-500">{l.system_qty}</td>}
                    <td className="px-4 py-2.5 text-right">
                      <input
                        type="number" min="0" value={l.counted_qty}
                        onChange={(e) => updateCounted(l, e.target.value)}
                        className="w-20 text-right rounded-lg border border-slate-200 px-2 py-1 text-sm outline-none focus:border-blue-500"
                      />
                    </td>
                    {isHQ && (
                      <td className={cn("px-4 py-2.5 text-right font-bold", l.variance > 0 ? "text-emerald-600" : l.variance < 0 ? "text-rose-600" : "text-slate-400")}>
                        {l.variance > 0 ? `+${l.variance}` : l.variance}
                      </td>
                    )}
                    <td className="px-4 py-2.5 text-right">
                      <button onClick={() => removeLine(l)} className="text-slate-300 hover:text-rose-500 transition"><FaTrash /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {showImport && (
        <div className="fixed inset-0 z-[300] bg-black/50 flex items-center justify-center p-4" onClick={closeImport}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-slate-800 mb-1">Import counted quantities</h3>
            <p className="text-xs text-slate-500 mb-4">
              CSV/Excel with two columns: <b>barcode</b> and <b>counted_qty</b> (also accepts "qty"/"quantity"/"count"). A barcode already counted in this session gets overwritten by the sheet's value.
            </p>

            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => e.target.files?.[0] && handleImportFile(e.target.files[0])}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-blue-600 file:text-white file:text-xs file:font-bold hover:file:bg-blue-700"
            />
            {importFileName && <p className="mt-2 text-xs text-slate-500">{importFileName} — {importRows.length} row(s) parsed</p>}
            {importParseError && <p className="mt-2 text-xs font-bold text-rose-600">{importParseError}</p>}

            {importRows.length > 0 && !importResult && (
              <>
                <div className="mt-4 max-h-56 overflow-y-auto rounded-xl border border-slate-200">
                  <table className="w-full text-xs">
                    <thead><tr className="bg-slate-50 text-slate-500"><th className="text-left px-3 py-2">Barcode</th><th className="text-right px-3 py-2">Counted Qty</th><th className="text-left px-3 py-2">Status</th></tr></thead>
                    <tbody>
                      {importRows.slice(0, 200).map((r, i) => {
                        const issue = rowIssue(r);
                        return (
                          <tr key={i} className="border-t border-slate-100">
                            <td className="px-3 py-1.5 font-mono">{r.barcode || "—"}</td>
                            <td className="px-3 py-1.5 text-right">{r.counted_qty || "—"}</td>
                            <td className={cn("px-3 py-1.5", issue ? "text-rose-600" : "text-emerald-600")}>{issue || "OK"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-xs text-slate-500">{validImportRows.length} valid, {invalidImportRows.length} skipped (will not be imported).</p>
              </>
            )}

            {importResult && (
              <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                <p className="font-bold flex items-center gap-1.5"><FaCheckCircle /> {importResult.imported} row(s) imported.</p>
                {importResult.unlisted_barcodes?.length > 0 && (
                  <p className="mt-1 text-amber-700">{importResult.unlisted_barcodes.length} barcode(s) weren't found in the product master and were added as unlisted: {importResult.unlisted_barcodes.slice(0, 10).join(", ")}{importResult.unlisted_barcodes.length > 10 ? "…" : ""}</p>
                )}
                {importResult.skipped_out_of_scope?.length > 0 && (
                  <p className="mt-1 text-rose-700">{importResult.skipped_out_of_scope.length} barcode(s) were out of this session's division/section/department scope and were skipped: {importResult.skipped_out_of_scope.slice(0, 10).join(", ")}{importResult.skipped_out_of_scope.length > 10 ? "…" : ""}</p>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 mt-5">
              <button onClick={closeImport} className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition">{importResult ? "Close" : "Cancel"}</button>
              {!importResult && (
                <button
                  onClick={runImport}
                  disabled={importing || validImportRows.length === 0}
                  className="px-4 py-2 bg-blue-600 text-white rounded-xl text-sm font-bold hover:bg-blue-700 transition disabled:opacity-60"
                >
                  {importing ? "Importing…" : `Import ${validImportRows.length} row(s)`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {cameraScanOpen && (
        <BarcodeScanModal
          title="Scan item for stock take"
          onClose={() => setCameraScanOpen(false)}
          onDetected={(text) => { setCameraScanOpen(false); scanBarcode(text); }}
        />
      )}

      {showNotCounted && createPortal(
        <div className="fixed inset-0 z-[300] bg-black/50 flex items-center justify-center p-4" onClick={() => setShowNotCounted(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-slate-800 mb-1">Not counted yet</h3>
            <p className="text-xs text-slate-500 mb-4">
              Items this {isHQ ? "warehouse" : "store"} has stock of that haven't been scanned or imported into this session yet. Count these before posting so nothing gets missed.
            </p>

            {notCountedLoading ? (
              <p className="text-sm text-slate-400 py-8 text-center">Loading…</p>
            ) : !notCounted || notCounted.length === 0 ? (
              <p className="text-sm font-semibold text-emerald-600 py-8 text-center">Nothing left — every item in scope has been counted.</p>
            ) : (
              <div className="rounded-xl border border-amber-200 overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-amber-50 text-xs font-bold text-amber-700 uppercase tracking-wider">
                      <th className="text-left px-3 py-2">Barcode</th>
                      <th className="text-left px-3 py-2">Product</th>
                      <th className="text-right px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {notCounted.map((it) => (
                      <tr key={it.barcode} className="border-t border-amber-100">
                        <td className="px-3 py-2 font-mono text-xs text-slate-600">{it.barcode}</td>
                        <td className="px-3 py-2 text-slate-800">{it.product || "—"}</td>
                        <td className="px-3 py-2 text-right">
                          <button
                            onClick={() => { setShowNotCounted(false); scanBarcode(it.barcode); }}
                            className="text-[11px] font-bold text-blue-600 hover:text-blue-800"
                          >
                            Count now
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end mt-4">
              <button onClick={() => setShowNotCounted(false)} className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition">Close</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {reconSession && createPortal(
        <div className="fixed inset-0 z-[300] bg-black/50 flex items-center justify-center p-4" onClick={() => setReconSession(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-slate-800 mb-1">Reconciliation — {reconSession.store_name || "HQ / Central"}</h3>
            <p className="text-xs text-slate-500 mb-4">
              What changed when this session was posted: system qty (and whether it came from a Data Hub import or live stock) vs. what was physically counted.
            </p>

            {reconLoading ? (
              <p className="text-sm text-slate-400 py-8 text-center">Loading…</p>
            ) : reconError ? (
              <p className="text-sm font-semibold text-rose-600 py-8 text-center">{reconError}</p>
            ) : reconData && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
                  {[
                    ["Added", reconData.summary.added, "text-emerald-700 bg-emerald-50"],
                    ["Discarded", reconData.summary.discarded, "text-rose-700 bg-rose-50"],
                    ["Matched", reconData.summary.matched, "text-slate-600 bg-slate-50"],
                    ["Net variance", reconData.summary.net_variance > 0 ? `+${reconData.summary.net_variance}` : reconData.summary.net_variance, "text-indigo-700 bg-indigo-50"],
                  ].map(([label, value, cls]) => (
                    <div key={label} className={cn("rounded-xl px-3 py-2", cls)}>
                      <p className="text-[10px] font-bold uppercase tracking-wide opacity-70">{label}</p>
                      <p className="text-lg font-black">{value}</p>
                    </div>
                  ))}
                </div>

                <div className="flex gap-2 mb-3">
                  {["all", "Added", "Discarded", "Matched"].map((f) => (
                    <button
                      key={f}
                      onClick={() => setReconFilter(f)}
                      className={cn(
                        "px-3 py-1 rounded-full text-[11px] font-bold",
                        reconFilter === f ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                      )}
                    >
                      {f === "all" ? "All" : f}
                    </button>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                        <th className="text-left px-3 py-2">Barcode</th>
                        <th className="text-left px-3 py-2">Product</th>
                        <th className="text-left px-3 py-2">Source</th>
                        <th className="text-right px-3 py-2">System</th>
                        <th className="text-right px-3 py-2">Counted</th>
                        <th className="text-right px-3 py-2">Variance</th>
                        <th className="text-left px-3 py-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {reconData.data.filter((r) => reconFilter === "all" || r.label === reconFilter).map((r) => (
                        <tr key={r.barcode} className="border-t border-slate-100">
                          <td className="px-3 py-2 font-mono text-slate-600">{r.barcode}</td>
                          <td className="px-3 py-2 text-slate-800 max-w-[220px] truncate">{r.product || "—"}</td>
                          <td className="px-3 py-2">
                            <span className={cn(
                              "px-2 py-0.5 rounded-full text-[10px] font-bold",
                              r.source === "Data Hub import" ? "bg-sky-50 text-sky-700" : r.source === "Live stock" ? "bg-slate-100 text-slate-600" : "bg-slate-50 text-slate-400"
                            )}>
                              {r.source}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500">{r.system_qty}</td>
                          <td className="px-3 py-2 text-right font-semibold text-slate-700">{r.counted_qty}</td>
                          <td className={cn(
                            "px-3 py-2 text-right font-bold",
                            r.variance > 0 ? "text-emerald-600" : r.variance < 0 ? "text-rose-600" : "text-slate-400"
                          )}>
                            {r.variance > 0 ? `+${r.variance}` : r.variance}
                          </td>
                          <td className="px-3 py-2 text-[10px] font-bold text-slate-400">{r.label}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div className="flex justify-end mt-4">
              <button onClick={() => setReconSession(null)} className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition">Close</button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
