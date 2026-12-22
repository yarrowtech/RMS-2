import { API_BASE_URL as APP_API_URL } from "../../config/api.js";


import React, { useEffect, useMemo, useState, useCallback, useRef } from "react";
import toast from "react-hot-toast";
import {
  FaWarehouse, FaHistory, FaSearch, FaPlus, FaSave, FaTrash, FaTimes,
  FaSync, FaArrowRight, FaBoxOpen, FaTruck, FaCheckCircle, FaClock,
  FaInbox, FaBarcode, FaFilePdf,
} from "react-icons/fa";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const API = APP_API_URL;

const cn = (...a) => a.filter(Boolean).join(" ");
const cryptoId = () => `id_${Math.random().toString(16).slice(2)}_${Date.now()}`;

// created_at now arrives as a proper UTC ISO string (see stock_allocation_
// routes.py) -- format it in the viewer's own local time instead of
// slicing the raw UTC digits, which used to display a time several hours
// off from when the dispatch actually happened.
const fmtLocal = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString(undefined, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
};

const INP = "w-full bg-white rounded-lg px-3 py-2 text-sm text-slate-900 border border-slate-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none placeholder:text-slate-400 transition";
const RO  = "bg-slate-100 cursor-not-allowed text-slate-600 border-slate-200 focus:ring-0";

// A typeable, searchable dropdown -- same pattern Stock Take already uses
// for its Division/Section/Department scope pickers. Types to filter
// `options`, click or Enter to pick one, blur closes it.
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
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          // Enter commits the top filtered suggestion (closest match to what
          // was typed) so this field is usable purely from the keyboard,
          // same as clicking it -- without requiring an exact-case match.
          if (filtered.length) onChange(filtered[0]);
          setOpen(false);
        }}
      />
      {value && !disabled && (
        <button type="button" onMouseDown={(e) => { e.preventDefault(); onChange(""); }}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
          <FaTimes size={11} />
        </button>
      )}
      {open && !disabled && filtered.length > 0 && (
        <div className="absolute z-20 mt-1 w-full max-h-52 overflow-y-auto rounded-xl border border-indigo-200 bg-white shadow-lg">
          {filtered.map((o) => (
            <button
              key={o}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); onChange(o); setOpen(false); }}
              className="block w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-indigo-50"
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   Tabs: Stock View | Dispatch | Pending Receipts | History
   The old instant "Send to Store" / "Return to Central" actions are
   replaced by Dispatch (creates a Transfer Out, in transit) and
   Receive (confirms and actually adds stock at the destination).
══════════════════════════════════════════════════════════════════ */
export default function InventoryManagementStockAllocation() {
  const [activeTab, setActiveTab] = useState("central");

  const storeId   = localStorage.getItem("store_id")   || "";
  const storeName = localStorage.getItem("store_name") || "";
  const isHQ      = !storeId;

  const token = localStorage.getItem("admin_token") || localStorage.getItem("access_token") || localStorage.getItem("token") || "";
  const headers = { Authorization: `Bearer ${token}` };

  const [centralStock, setCentralStock] = useState([]);
  const [storeStock,   setStoreStock]   = useState([]);
  const [stores,       setStores]       = useState([]);
  const [history,      setHistory]      = useState([]);
  const [pending,      setPending]      = useState([]);
  const [loading,      setLoading]      = useState(false);
  const [saving,       setSaving]       = useState(false);
  const [receivingId,  setReceivingId]  = useState(null);

  const [dispatchTo,    setDispatchTo]    = useState("");
  const [dispatchNotes, setDispatchNotes] = useState("");
  const genInvoiceRef = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `DSP-${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  };
  const [dispatchRef,   setDispatchRef]   = useState(genInvoiceRef());
 const [dispatchLines, setDispatchLines] = useState([
    { lineId: cryptoId(), barcode: "", product: "", available: 0, qty: "", rate: 0 },
  ]);

  const [lastDispatch, setLastDispatch] = useState(null);
  const [tenantKyb,    setTenantKyb]    = useState(null);

  const [search, setSearch] = useState("");
  const [histSearch, setHistSearch] = useState("");
  const [catFilter, setCatFilter] = useState({ division: "", section: "", department: "" });
  const [dispatchCatFilter, setDispatchCatFilter] = useState({ division: "", section: "", department: "" });

  const fetchCentralStock = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API}/stock-allocation/central-stock`, { headers });
      const data = await res.json();
      setCentralStock(Array.isArray(data.data) ? data.data : []);
    } catch { toast.error("Failed to load central stock"); }
    finally { setLoading(false); }
  }, []);

  const fetchOwnStoreStock = useCallback(async () => {
    if (!storeId) return;
    try {
      const res = await fetch(`${API}/stock-allocation/store-stock/${storeId}`, { headers });
      const data = await res.json();
      setStoreStock(Array.isArray(data.data) ? data.data : []);
    } catch { toast.error("Failed to load store stock"); }
  }, [storeId]);

  const fetchStores = useCallback(async () => {
    try {
      const res = await fetch(`${API}/superadmin/stores/list`, { headers });
      const data = await res.json();
      setStores(Array.isArray(data.stores) ? data.stores : []);
    } catch {}
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API}/stock-allocation/history${storeId ? `?store_id=${storeId}` : ""}`, { headers });
      const data = await res.json();
      setHistory(Array.isArray(data.data) ? data.data : []);
    } catch { toast.error("Failed to load history"); }
    finally { setLoading(false); }
  }, [storeId]);

  const fetchPending = useCallback(async () => {
    try {
      setLoading(true);
      const location = isHQ ? "central" : storeId;
      const res = await fetch(`${API}/stock-transfers/pending/${location}`, { headers });
      const data = await res.json();
      setPending(Array.isArray(data.data) ? data.data : []);
    } catch { toast.error("Failed to load pending receipts"); }
    finally { setLoading(false); }
  }, [isHQ, storeId]);

  useEffect(() => {
    fetchStores();
    if (isHQ) {
      fetchCentralStock();
      // Letterhead details (legal name / GSTIN / address) for the Transfer
      // Out challan -- only HQ logins can reach /hq/kyb, matching this
      // document itself being an HQ-only "after dispatch" artifact.
      fetch(`${API}/hq/kyb`, { headers })
        .then((r) => r.json())
        .then((d) => setTenantKyb(d?.data || null))
        .catch(() => {});
    } else {
      fetchOwnStoreStock();
    }
  }, []);

  useEffect(() => {
    if (activeTab === "history") fetchHistory();
    if (activeTab === "pending") fetchPending();
  }, [activeTab]);

  const sourceStock = isHQ ? centralStock : storeStock;

  // Division/Section/Department cascading options, derived live from
  // whatever stock is actually loaded -- same approach Stock Take already
  // uses for its own scope pickers, instead of a hardcoded category list.
  const makeCatOptions = (stock, filter) => ({
    divisionOptions: [...new Set(stock.map((r) => r.division).filter(Boolean))].sort(),
    sectionOptions: [...new Set(stock.filter((r) => !filter.division || r.division === filter.division).map((r) => r.section).filter(Boolean))].sort(),
    departmentOptions: [...new Set(stock.filter((r) => (!filter.division || r.division === filter.division) && (!filter.section || r.section === filter.section)).map((r) => r.department).filter(Boolean))].sort(),
  });
  const matchesCatFilter = (r, filter) =>
    (!filter.division || r.division === filter.division) &&
    (!filter.section || r.section === filter.section) &&
    (!filter.department || r.department === filter.department);

  const { divisionOptions, sectionOptions, departmentOptions } = useMemo(
    () => makeCatOptions(sourceStock, catFilter), [sourceStock, catFilter.division, catFilter.section]
  );
  const filteredStock = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sourceStock.filter((r) => {
      if (!matchesCatFilter(r, catFilter)) return false;
      if (!q) return true;
      return (r.barcode || "").toLowerCase().includes(q) ||
        (r.description || "").toLowerCase().includes(q) ||
        (r.sku || "").toLowerCase().includes(q);
    });
  }, [sourceStock, search, catFilter]);

  const dispatchCatOptions = useMemo(
    () => makeCatOptions(sourceStock, dispatchCatFilter), [sourceStock, dispatchCatFilter.division, dispatchCatFilter.section]
  );
  const dispatchCatMatches = useMemo(() => {
    const hasFilter = dispatchCatFilter.division || dispatchCatFilter.section || dispatchCatFilter.department;
    if (!hasFilter) return [];
    return sourceStock.filter((r) => matchesCatFilter(r, dispatchCatFilter) && (r.available ?? r.stockQty ?? 0) > 0);
  }, [sourceStock, dispatchCatFilter]);

  const filteredHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (r) =>
        (r.barcode || "").toLowerCase().includes(q) ||
        (r.from_store || "").toLowerCase().includes(q) ||
        (r.to_store || "").toLowerCase().includes(q) ||
        (r.refNo || "").toLowerCase().includes(q)
    );
  }, [history, histSearch]);

  // Formal "Transfer Out" delivery challan, drawn onto whatever page of
  // `doc` is currently active -- shared by the single-dispatch export below
  // and the History tab's per-transfer re-export, so both produce the exact
  // same document instead of two different "PDF export" styles. Stock
  // moving between a retailer's own locations under one GSTIN isn't a sale,
  // so tax columns are printed at 0.00 (a delivery challan, not a tax
  // invoice); the layout otherwise mirrors the GST invoice format already
  // used for vendor purchases (see Mbuyer/PurchesInvoice.jsx) so store staff
  // recognize the document on sight.
  const renderChallan = (doc, info) => {
    const pageW = doc.internal.pageSize.getWidth();
    const left = 40, right = pageW - 40;
    let y = 46;

    const legalName = tenantKyb?.legal_name || "";
    const gstin = tenantKyb?.gstin || "";
    const pan = tenantKyb?.pan || "";
    const address = tenantKyb?.business_address || "";

    doc.setFont("helvetica", "bold"); doc.setFontSize(15);
    doc.text(legalName || "Stock Transfer", left, y);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(90);
    y += 14;
    if (address) { doc.text(address, left, y); y += 11; }
    const gstLine = [gstin && `GSTIN: ${gstin}`, pan && `PAN: ${pan}`].filter(Boolean).join("   ·   ");
    if (gstLine) { doc.text(gstLine, left, y); y += 11; }
    doc.setTextColor(0);

    doc.setFont("helvetica", "bold"); doc.setFontSize(11);
    doc.text("DELIVERY CHALLAN — STOCK TRANSFER (NOT FOR SALE)", left, (y += 16));

    y += 14;
    doc.setDrawColor(200); doc.line(left, y, right, y);
    y += 16;

    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    const colW = (right - left) / 2;
    const printTop = y;
    doc.setFont("helvetica", "bold"); doc.text("Invoice / Ref No:", left, y);
    doc.setFont("helvetica", "normal"); doc.text(info.invoiceNo || "—", left + 95, y);
    doc.setFont("helvetica", "bold"); doc.text("Date:", left + colW, y);
    doc.setFont("helvetica", "normal"); doc.text(info.date.toLocaleString(), left + colW + 40, y);
    y += 15;
    doc.setFont("helvetica", "bold"); doc.text("Prepared By:", left, y);
    doc.setFont("helvetica", "normal"); doc.text(info.createdBy || "—", left + 95, y);
    y += 20;

    doc.setDrawColor(220); doc.line(left, y, right, y);
    y += 16;

    doc.setFont("helvetica", "bold"); doc.text("Bill To / Ship To", left, y);
    y += 13;
    doc.setFont("helvetica", "normal");
    doc.text(info.toStoreName || "—", left, y); y += 11;
    if (info.toStoreAddress) { doc.text(info.toStoreAddress, left, y); y += 11; }
    if (gstin) { doc.text(`GSTIN: ${gstin}`, left, y); y += 11; }
    y += 8;

    autoTable(doc, {
      startY: y,
      head: [["#", "Item", "Barcode", "HSN", "Qty", "UOM", "Rate", "Amount", "CGST", "SGST", "IGST", "Total"]],
      body: info.items.map((it, i) => {
        const amount = Number(it.qty) * Number(it.rate || 0);
        // Real per-item GST rate from the product master, where set —
        // internal stock transfers between a retailer's own locations
        // under one GSTIN are still non-taxable (a delivery challan, not
        // a sale), so this is shown for reference/compliance, not charged;
        // the Total column deliberately excludes it.
        const cgst = amount * (Number(it.cgst_rate || 0) / 100);
        const sgst = amount * (Number(it.sgst_rate || 0) / 100);
        const igst = amount * (Number(it.igst_rate || 0) / 100);
        return [
          i + 1, it.product || "—", it.barcode || "—", it.hsn_code || "—", it.qty, "PCS",
          Number(it.rate || 0).toFixed(2), amount.toFixed(2),
          cgst.toFixed(2), sgst.toFixed(2), igst.toFixed(2), amount.toFixed(2),
        ];
      }),
      styles: { font: "helvetica", fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: { 0: { cellWidth: 20 }, 4: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right" }, 8: { halign: "right" }, 9: { halign: "right" }, 10: { halign: "right" }, 11: { halign: "right" } },
      margin: { left, right: pageW - right },
    });

    let endY = doc.lastAutoTable.finalY + 16;
    const basicAmount = info.items.reduce((s, it) => s + Number(it.qty) * Number(it.rate || 0), 0);
    const totalQty = info.items.reduce((s, it) => s + Number(it.qty), 0);

    doc.setFont("helvetica", "bold"); doc.setFontSize(9);
    doc.text(`Total Qty: ${totalQty}`, left, endY);
    doc.text(`Basic Amount: ${basicAmount.toFixed(2)}`, left + colW, endY);
    endY += 14;
    doc.text(`Total Value: ${basicAmount.toFixed(2)}`, left + colW, endY);
    endY += 10;

    if (info.notes) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(8);
      endY += 14;
      doc.text(`Remarks: ${info.notes}`, left, endY);
    }

    const sigY = Math.max(endY + 60, doc.internal.pageSize.getHeight() - 90);
    doc.setDrawColor(150);
    doc.line(left, sigY, left + 140, sigY);
    doc.line(left + colW, sigY, left + colW + 140, sigY);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8);
    doc.text("Delivered By", left, sigY + 12);
    doc.text("Authorized Signatory", left + colW, sigY + 12);
  };

  // Single-dispatch export, right after a dispatch is made.
  const exportTransferOutChallan = (info) => {
    if (!info || !info.items?.length) { toast.error("Nothing to export."); return; }
    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    renderChallan(doc, info);
    doc.save(`transfer-out-${(info.invoiceNo || "dispatch").replace(/[^\w-]/g, "_")}.pdf`);
  };

  // History tab's "Download PDF" — one formal Transfer Out challan per
  // transfer (grouped by refNo, since History itself is one row per line
  // item), as additional pages of a single PDF, instead of the old flat
  // barcode-list table.
  const exportHistoryPdf = () => {
    if (!filteredHistory.length) { toast.error("Nothing to export."); return; }
    const groups = new Map();
    for (const r of filteredHistory) {
      const key = r.refNo || r.id;
      if (!groups.has(key)) {
        groups.set(key, {
          invoiceNo: r.invoiceNo || r.refNo || "",
          date: r.created_at ? new Date(r.created_at) : new Date(),
          toStoreName: r.to_store || "Central Inventory",
          toStoreAddress: "",
          createdBy: r.createdBy || "",
          notes: r.notes || "",
          items: [],
        });
      }
      groups.get(key).items.push({
        product: r.product, barcode: r.barcode, qty: r.qty, rate: r.rate, hsn_code: r.hsn_code,
        cgst_rate: r.cgst_rate, sgst_rate: r.sgst_rate, igst_rate: r.igst_rate,
      });
    }

    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    let first = true;
    for (const info of groups.values()) {
      if (!first) doc.addPage();
      renderChallan(doc, info);
      first = false;
    }
    doc.save(`stock-dispatch-history-${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  // const fillDispatchLine = (lineId, barcode) => {
  //   const found = sourceStock.find((r) => r.barcode === barcode.trim());
  //   setDispatchLines((lines) =>
  //     lines.map((l) =>
  //       l.lineId !== lineId ? l : {
  //         ...l, barcode,
  //         product:   found ? (found.description || barcode) : l.product,
  //         available: found ? (found.available ?? found.stockQty ?? 0) : 0,
  //       }
  //     )
  //   );
  // };

  const fillDispatchLine = (lineId, barcode) => {
    const found = sourceStock.find((r) => r.barcode === barcode.trim());
    setDispatchLines((lines) =>
      lines.map((l) =>
        l.lineId !== lineId ? l : {
          ...l, barcode,
          product:   found ? (found.description || barcode) : l.product,
          available: found ? (found.available ?? found.stockQty ?? 0) : 0,
          rate:      found ? (found.rate || 0) : 0,   // ← pull rate from stock
          hsn_code:  found ? (found.hsn_code || "") : "",
          cgst_rate: found ? (found.cgst_rate || 0) : 0,
          sgst_rate: found ? (found.sgst_rate || 0) : 0,
          igst_rate: found ? (found.igst_rate || 0) : 0,
        }
      )
    );
  };

 const addDispatchLine = () =>
    setDispatchLines((l) => [...l, { lineId: cryptoId(), barcode: "", product: "", available: 0, qty: "", rate: 0, hsn_code: "", cgst_rate: 0, sgst_rate: 0, igst_rate: 0 }]);

  // Scan-to-add: scanning (or typing + Enter) a barcode bumps an existing
  // line's qty by 1 or fills/appends a fresh line, so a physical scanner can
  // build the whole dispatch without clicking "Add Item" or hunting for a
  // specific row's box each time.
  const [scanDispatch, setScanDispatch] = useState("");
  const scanDispatchRef = useRef(null);
  const addOrIncrementDispatchLine = (rawCode) => {
    const code = rawCode.trim();
    if (!code) return;
    setDispatchLines((lines) => {
      const existing = lines.find((l) => l.barcode === code);
      if (existing) {
        return lines.map((l) => l.lineId === existing.lineId
          ? { ...l, qty: Math.min(Number(l.available) || 0, (Number(l.qty) || 0) + 1) }
          : l);
      }
      const found = sourceStock.find((r) => r.barcode === code);
      if (!found) toast.error(`Barcode ${code} not found in ${isHQ ? "central" : "store"} stock.`);
      const blankIdx = lines.findIndex((l) => !l.barcode.trim());
      const newLine = {
        lineId: cryptoId(), barcode: code,
        product: found ? (found.description || code) : "",
        available: found ? (found.available ?? found.stockQty ?? 0) : 0,
        qty: 1, rate: found ? (found.rate || 0) : 0,
        hsn_code: found ? (found.hsn_code || "") : "",
        cgst_rate: found ? (found.cgst_rate || 0) : 0,
        sgst_rate: found ? (found.sgst_rate || 0) : 0,
        igst_rate: found ? (found.igst_rate || 0) : 0,
      };
      return blankIdx >= 0 ? lines.map((l, i) => (i === blankIdx ? newLine : l)) : [...lines, newLine];
    });
    setScanDispatch("");
    scanDispatchRef.current?.focus();
  };


  const removeDispatchLine = (lineId) => {
    if (dispatchLines.length <= 1) { toast.error("At least one item required"); return; }
    setDispatchLines((lines) => lines.filter((x) => x.lineId !== lineId));
  };

  const setDispatchQty = (lineId, qty) =>
    setDispatchLines((lines) => lines.map((x) => (x.lineId !== lineId ? x : { ...x, qty })));

  const handleDispatch = async () => {
    if (isHQ && !dispatchTo) { toast.error("Select a destination store."); return; }
    // invoiceNo is auto-generated by default — only blocked if user manually cleared it

    const items = dispatchLines
      .filter((l) => l.barcode.trim() && Number(l.qty) > 0)
      .map((l) => ({
        barcode: l.barcode.trim(), product: l.product, qty: Number(l.qty), rate: Number(l.rate) || 0,
        hsn_code: l.hsn_code || "", cgst_rate: Number(l.cgst_rate) || 0, sgst_rate: Number(l.sgst_rate) || 0, igst_rate: Number(l.igst_rate) || 0,
      }));
    if (!items.length) { toast.error("Add at least one item with quantity."); return; }

    const overQty = dispatchLines.find((l) => Number(l.qty) > Number(l.available));
    if (overQty) { toast.error(`Qty for ${overQty.barcode} exceeds available stock.`); return; }

    const payload = {
      from_store_id: isHQ ? null : storeId,
      to_store_id:   isHQ ? dispatchTo : null,
      invoiceNo:     dispatchRef.trim(),
      remarks:       dispatchNotes,
      lines:         items,
      createdBy:     localStorage.getItem("admin_name") || "Inventory",
    };

    try {
      setSaving(true);
      const res = await fetch(`${API}/stock-transfers/`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      console.error("Stock transfer response:", {
  status: res.status,
  detail: data.detail,
  data,
});
      if (!res.ok) throw new Error(data.detail || "Dispatch failed");

      toast.success(data.message || "Stock dispatched — awaiting receipt confirmation.");

      // Keep what was just dispatched around so the Transfer Out document can
      // be (re)downloaded from the banner below without re-submitting, since
      // the create endpoint itself doesn't echo back the stored line items.
      const destStore = stores.find((s) => s.id === dispatchTo);
      const dispatchInfo = {
        invoiceNo: payload.invoiceNo,
        date: new Date(),
        toStoreName: isHQ ? (destStore?.name || "Store/Branch") : "Central Inventory",
        toStoreAddress: isHQ ? (destStore?.address || "") : "",
        notes: dispatchNotes,
        createdBy: payload.createdBy,
        items,
      };
      setLastDispatch(dispatchInfo);
      if (isHQ) exportTransferOutChallan(dispatchInfo);

      setDispatchLines([{ lineId: cryptoId(), barcode: "", product: "", available: 0, qty: "", rate: 0, hsn_code: "" }]);
      setDispatchTo(""); setDispatchNotes(""); setDispatchRef(genInvoiceRef());
      if (isHQ) await fetchCentralStock(); else await fetchOwnStoreStock();
    } catch (e) {
      toast.error(e.message || "Dispatch failed");
    } finally {
      setSaving(false);
    }
  };

  const handleReceive = async (transferId) => {
    try {
      setReceivingId(transferId);
      const res = await fetch(`${API}/stock-transfers/${transferId}/receive`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ receivedBy: localStorage.getItem("admin_name") || "Admin" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Receive failed");

      toast.success(data.message || "Receipt confirmed — stock added.");
      await fetchPending();
      if (isHQ) await fetchCentralStock(); else await fetchOwnStoreStock();
    } catch (e) {
      toast.error(e.message || "Receive failed");
    } finally {
      setReceivingId(null);
    }
  };

  const TABS = [
    { key: "central",  label: isHQ ? "Central Stock" : "My Store Stock", icon: <FaWarehouse /> },
    { key: "dispatch", label: isHQ ? "Dispatch to Store" : "Return to Central", icon: <FaArrowRight /> },
    { key: "pending",  label: "Pending Receipts", icon: <FaInbox />, badge: pending.length },
    { key: "history",  label: "History", icon: <FaHistory /> },
  ];

  return (
    <div className="min-h-full w-full px-3 sm:px-4 lg:px-6 py-4 flex flex-col gap-4">

      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex items-center gap-3">
          <FaBoxOpen className="text-indigo-600 text-2xl shrink-0" />
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Stock Transfers</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isHQ
                ? "Dispatch stock to stores — they confirm receipt to complete the transfer"
                : `Manage stock movement for ${storeName || "your store"}`}
            </p>
          </div>
        </div>
        <button
          onClick={() => { fetchStores(); isHQ ? fetchCentralStock() : fetchOwnStoreStock(); fetchPending(); }}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50 transition shadow-sm"
        >
          <FaSync size={12} /> Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl shadow-inner w-max">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={cn(
              "relative flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition",
              activeTab === tab.key ? "bg-white text-indigo-700 shadow border border-slate-200" : "text-slate-500 hover:text-slate-800"
            )}
          >
            <span className="text-xs">{tab.icon}</span>
            {tab.label}
            {tab.badge > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-black">
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {activeTab === "central" && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { label: "Total SKUs", value: filteredStock.length, color: "indigo" },
              { label: "Total Units", value: filteredStock.reduce((s, r) => s + (r.stockQty || 0), 0), color: "slate" },
              { label: "Available Now", value: filteredStock.reduce((s, r) => s + (r.available ?? r.stockQty ?? 0), 0), color: "emerald" },
            ].map((c) => (
              <div key={c.label} className={cn("rounded-xl p-4 border",
                c.color === "indigo"  && "bg-indigo-50 border-indigo-200 text-indigo-700",
                c.color === "slate"   && "bg-slate-50 border-slate-200 text-slate-700",
                c.color === "emerald" && "bg-emerald-50 border-emerald-200 text-emerald-700"
              )}>
                <div className="text-xs font-bold uppercase tracking-wide opacity-70">{c.label}</div>
                <div className="mt-1 text-2xl font-black">{Number(c.value).toLocaleString("en-IN")}</div>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-xl shadow-sm p-3 border border-slate-200 flex items-center gap-3">
            <FaSearch className="text-slate-400 shrink-0" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by barcode, description, SKU..."
              className="flex-1 outline-none text-sm text-slate-800 placeholder:text-slate-400" />
            {search && <button onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-600"><FaTimes size={12} /></button>}
          </div>

          <div className="bg-white rounded-xl shadow-sm p-3 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <SearchableSelect
              placeholder="Filter: Division"
              value={catFilter.division}
              options={divisionOptions}
              onChange={(v) => setCatFilter((f) => ({ ...f, division: v, section: "", department: "" }))}
            />
            <SearchableSelect
              placeholder={catFilter.division ? "Filter: Section" : "Any section"}
              value={catFilter.section}
              options={sectionOptions}
              disabled={!catFilter.division}
              onChange={(v) => setCatFilter((f) => ({ ...f, section: v, department: "" }))}
            />
            <SearchableSelect
              placeholder={catFilter.section ? "Filter: Department" : "Any department"}
              value={catFilter.department}
              options={departmentOptions}
              disabled={!catFilter.section}
              onChange={(v) => setCatFilter((f) => ({ ...f, department: v }))}
            />
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="overflow-auto max-h-[56vh]">
              <table className="w-full text-sm min-w-[700px]">
                <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200">
                  <tr>
                    {["Barcode", "SKU", "Description", "Stock Qty", "Division", "Section", "Department"].map((h) => (
                      <th key={h} className="px-3 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {loading ? (
                    <tr><td colSpan={7} className="py-16 text-center text-slate-400">
                      <div className="flex items-center justify-center gap-2">
                        <div className="w-5 h-5 border-2 border-slate-200 border-t-indigo-600 rounded-full animate-spin" /> Loading…
                      </div>
                    </td></tr>
                  ) : filteredStock.length === 0 ? (
                    <tr><td colSpan={7} className="py-16 text-center text-slate-400">No stock found.</td></tr>
                  ) : filteredStock.map((row) => (
                    <tr key={row.barcode} className="hover:bg-slate-50 transition-colors">
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-600">{row.barcode}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">{row.sku || "—"}</td>
                      <td className="px-3 py-2.5 text-sm font-medium text-slate-800">{row.description || row.barcode}</td>
                      <td className="px-3 py-2.5">
                        <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold border",
                          (row.stockQty || 0) <= 0 ? "bg-rose-50 text-rose-700 border-rose-200" :
                          (row.stockQty || 0) <= 20 ? "bg-amber-50 text-amber-700 border-amber-200" :
                          "bg-emerald-50 text-emerald-700 border-emerald-200")}>
                          {row.stockQty || 0}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">{row.division || "—"}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">{row.section || "—"}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">{row.department || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 border-t border-slate-100 text-xs text-slate-400">{filteredStock.length} items shown</div>
          </div>
        </div>
      )}

      {activeTab === "dispatch" && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5">
          <h2 className="text-base font-bold text-slate-800 mb-1 flex items-center gap-2">
            <FaTruck className="text-indigo-500" />
            {isHQ ? "Dispatch Stock to Store / Branch" : "Return Stock to Central"}
          </h2>
          <p className="text-xs text-slate-500 mb-4">
            Stock is deducted immediately on dispatch. It only appears at the destination once they confirm receipt.
          </p>

          {isHQ && lastDispatch && (
            <div className="mb-5 flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-xs text-emerald-800">
                <span className="font-bold">Dispatched {lastDispatch.invoiceNo}</span> to {lastDispatch.toStoreName} — Transfer Out document ready.
              </div>
              <button type="button" onClick={() => exportTransferOutChallan(lastDispatch)}
                className="shrink-0 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition">
                <FaFilePdf /> Download Transfer Out
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
            {isHQ && (
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Destination Store / Branch *</label>
                <select className={INP} value={dispatchTo} onChange={(e) => setDispatchTo(e.target.value)}>
                  <option value="">— Select store or branch —</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.code}) — {s.type}{s.city ? `, ${s.city}` : ""}</option>
                  ))}
                </select>
              </div>
            )}
            {!isHQ && (
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Destination</label>
                <input className={cn(INP, RO)} value="Central Inventory" readOnly />
              </div>
            )}
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Invoice / Reference No <span className="text-slate-400 font-normal">(auto-generated, editable)</span>
              </label>
              <input className={INP} value={dispatchRef} onChange={(e) => setDispatchRef(e.target.value)} placeholder="Auto-generated" />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">Notes (optional)</label>
              <input className={INP} value={dispatchNotes} onChange={(e) => setDispatchNotes(e.target.value)} placeholder="e.g. Season stock dispatch" />
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden mb-4">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
              <span className="font-bold text-sm text-slate-800">Browse by category &amp; bulk add</span>
              <p className="text-[11px] text-slate-500 mt-0.5">Narrow to one Division / Section / Department to see everything in it, then add individual items or all of them at once.</p>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <SearchableSelect
                  placeholder="Division"
                  value={dispatchCatFilter.division}
                  options={dispatchCatOptions.divisionOptions}
                  onChange={(v) => setDispatchCatFilter((f) => ({ ...f, division: v, section: "", department: "" }))}
                />
                <SearchableSelect
                  placeholder={dispatchCatFilter.division ? "Section" : "Division first"}
                  value={dispatchCatFilter.section}
                  options={dispatchCatOptions.sectionOptions}
                  disabled={!dispatchCatFilter.division}
                  onChange={(v) => setDispatchCatFilter((f) => ({ ...f, section: v, department: "" }))}
                />
                <SearchableSelect
                  placeholder={dispatchCatFilter.section ? "Department" : "Section first"}
                  value={dispatchCatFilter.department}
                  options={dispatchCatOptions.departmentOptions}
                  disabled={!dispatchCatFilter.section}
                  onChange={(v) => setDispatchCatFilter((f) => ({ ...f, department: v }))}
                />
              </div>
              {dispatchCatMatches.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-2 bg-indigo-50 border-b border-indigo-100">
                    <span className="text-xs font-bold text-indigo-800">{dispatchCatMatches.length} item(s) match this category</span>
                    <button type="button"
                      onClick={() => dispatchCatMatches.forEach((r) => addOrIncrementDispatchLine(r.barcode))}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">
                      <FaPlus size={9} /> Add all {dispatchCatMatches.length}
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-50">
                    {dispatchCatMatches.map((r) => (
                      <div key={r.barcode} className="flex items-center justify-between px-3 py-1.5 text-xs hover:bg-slate-50">
                        <div className="min-w-0">
                          <span className="font-mono text-slate-500 mr-2">{r.barcode}</span>
                          <span className="text-slate-700">{r.description || r.barcode}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-slate-400">Avail: {r.available ?? r.stockQty ?? 0}</span>
                          <button type="button" onClick={() => addOrIncrementDispatchLine(r.barcode)}
                            className="h-6 w-6 rounded-md bg-indigo-100 text-indigo-700 hover:bg-indigo-600 hover:text-white flex items-center justify-center transition">
                            <FaPlus size={9} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden mb-4">
            <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200">
              <span className="font-bold text-sm text-slate-800">Items to Dispatch</span>
              <button type="button" onClick={addDispatchLine}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">
                <FaPlus size={10} /> Add Item
              </button>
            </div>
            <div className="px-4 pt-3 bg-slate-50/60">
              <label className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 mb-1">
                <FaBarcode /> Scan barcode to add / +1 qty
              </label>
              <input
                ref={scanDispatchRef}
                value={scanDispatch}
                onChange={(e) => setScanDispatch(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOrIncrementDispatchLine(scanDispatch); } }}
                placeholder="Scan or type a barcode, then press Enter"
                className="w-full rounded-lg border border-indigo-200 bg-indigo-50/40 px-3 py-2 text-sm font-mono text-indigo-900 placeholder:text-indigo-300 placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[700px]">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>{["Barcode", "Product", "Available", "Qty to Dispatch", ""].map((h) => (
                    <th key={h} className="px-3 py-2 text-left text-xs font-bold text-slate-500">{h}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {dispatchLines.map((l) => (
                    <tr key={l.lineId} className="hover:bg-slate-50">
                      <td className="px-2 py-1.5 w-44">
                        <input className={cn(INP, "font-mono text-xs")} value={l.barcode}
                          onChange={(e) => fillDispatchLine(l.lineId, e.target.value)} placeholder="Scan barcode" />
                      </td>
                      <td className="px-2 py-1.5 min-w-[180px]">
                        <input className={cn(INP, RO)} value={l.product} readOnly placeholder="Auto-filled" />
                      </td>
                      <td className="px-2 py-1.5 w-32">
                        <input className={cn(INP, RO, "text-center font-bold", l.available <= 0 ? "text-rose-600" : "text-emerald-700")} value={l.available} readOnly />
                      </td>
                      <td className="px-2 py-1.5 w-32">
                        <input type="number" min="0" max={l.available}
                          className={cn(INP, "bg-indigo-50 border-indigo-300 focus:border-indigo-500 text-center font-bold text-indigo-700")}
                          value={l.qty} onChange={(e) => setDispatchQty(l.lineId, e.target.value)} placeholder="0" />
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <button type="button" onClick={() => removeDispatchLine(l.lineId)}
                          className="h-8 w-8 rounded-lg bg-slate-800 text-white hover:bg-rose-600 flex items-center justify-center transition mx-auto">
                          <FaTrash size={11} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="text-sm text-slate-500">
              Total items: <strong className="text-slate-800">{dispatchLines.filter((l) => l.barcode.trim() && Number(l.qty) > 0).length}</strong>
              {" "}· Total qty: <strong className="text-indigo-700">{dispatchLines.reduce((s, l) => s + (Number(l.qty) || 0), 0)}</strong>
            </div>
            <button type="button" onClick={handleDispatch} disabled={saving}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 transition shadow-sm disabled:opacity-50">
              {saving ? (<><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Dispatching…</>) : (<><FaSave size={13} /> Dispatch Stock</>)}
            </button>
          </div>
        </div>
      )}

      {activeTab === "pending" && (
        <div className="flex flex-col gap-4">
          {loading ? (
            <div className="flex items-center justify-center py-16 gap-2 text-slate-400">
              <div className="w-5 h-5 border-2 border-slate-200 border-t-indigo-600 rounded-full animate-spin" /> Loading…
            </div>
          ) : pending.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
              <FaCheckCircle className="text-emerald-400 text-3xl mx-auto mb-3" />
              <p className="text-sm text-slate-500">No pending receipts. Everything dispatched to {isHQ ? "Central" : "this store"} has been received.</p>
            </div>
          ) : (
            pending.map((tr) => (
              <div key={tr.id} className="bg-white rounded-xl border border-amber-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-3">
                    <FaClock className="text-amber-600" />
                    <div>
                      <p className="text-sm font-bold text-amber-900">{tr.refNo}</p>
                      <p className="text-xs text-amber-600">From: {tr.fromWh || "Central"} · Dispatched {tr.date}</p>
                    </div>
                  </div>
                  <button onClick={() => handleReceive(tr.id)} disabled={receivingId === tr.id}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition disabled:opacity-50">
                    {receivingId === tr.id
                      ? (<><div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Confirming…</>)
                      : (<><FaCheckCircle size={12} /> Confirm Receipt</>)}
                  </button>
                </div>
                <div className="p-4">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-slate-400 uppercase font-bold">
                        <th className="text-left pb-2">Barcode</th>
                        <th className="text-left pb-2">Product</th>
                        <th className="text-right pb-2">Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {(tr.lines || []).map((l, i) => (
                        <tr key={i}>
                          <td className="py-1.5 font-mono text-slate-600">{l.barcode}</td>
                          <td className="py-1.5 text-slate-800">{l.product}</td>
                          <td className="py-1.5 text-right font-bold text-slate-700">{l.qty}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-2 pt-2 border-t border-slate-100 flex justify-between text-xs">
                    <span className="text-slate-400">Total {tr.lines?.length || 0} line(s)</span>
                    <span className="font-bold text-slate-700">Qty: {tr.totalQty}</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === "history" && (
        <div className="flex flex-col gap-4">
          <div className="bg-white rounded-xl shadow-sm p-3 border border-slate-200 flex items-center gap-3">
            <FaSearch className="text-slate-400 shrink-0" />
            <input value={histSearch} onChange={(e) => setHistSearch(e.target.value)} placeholder="Search by barcode, store, ref no..."
              className="flex-1 outline-none text-sm text-slate-800 placeholder:text-slate-400" />
            <button onClick={exportHistoryPdf} type="button"
              className="shrink-0 inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 text-xs font-bold hover:bg-rose-100 transition-colors">
              <FaFilePdf /> Download PDF
            </button>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="overflow-auto max-h-[60vh]">
              <table className="w-full text-sm min-w-[800px]">
                <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200">
                  <tr>{["Date", "Ref No", "Status", "Barcode", "Product", "Qty", "From", "To"].map((h) => (
                    <th key={h} className="px-3 py-2.5 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {loading ? (
                    <tr><td colSpan={8} className="py-16 text-center text-slate-400">
                      <div className="flex items-center justify-center gap-2">
                        <div className="w-5 h-5 border-2 border-slate-200 border-t-indigo-600 rounded-full animate-spin" /> Loading…
                      </div>
                    </td></tr>
                  ) : filteredHistory.length === 0 ? (
                    <tr><td colSpan={8} className="py-16 text-center text-slate-400">No transfer history yet.</td></tr>
                  ) : filteredHistory.map((row, i) => (
                    <tr key={`${row.id}-${i}`} className="hover:bg-slate-50 transition-colors">
                      <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">{fmtLocal(row.created_at)}</td>
                      <td className="px-3 py-2.5 text-xs font-bold text-slate-700">{row.refNo}</td>
                      <td className="px-3 py-2.5">
                        <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold border",
                          row.status === "Received" ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                          row.status === "Dispatched" ? "bg-amber-50 text-amber-700 border-amber-200" :
                          "bg-slate-50 text-slate-600 border-slate-200")}>
                          {row.status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-600">{row.barcode}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{row.product || "—"}</td>
                      <td className="px-3 py-2.5 text-sm font-bold text-slate-800">{row.qty}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{row.from_store || "Central"}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{row.to_store || "Central"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 border-t border-slate-100 text-xs text-slate-400">{filteredHistory.length} records</div>
          </div>
        </div>
      )}
    </div>
  );
}