import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { FaSitemap, FaFileExcel, FaFilePdf, FaChevronDown, FaChevronRight } from "react-icons/fa";
import { ReportHeader, StatTile, SectionCard, EmptyState, LoadingState, ErrorState } from "./reportKit.jsx";
import { fetchReport, fmtINR, fmtNum } from "./reportUtils.js";

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function monthAgoStr() {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
}

// Flattens the division -> section -> department -> item tree into export
// rows, repeating the hierarchy labels on each item row so Excel/PDF stay
// simple flat tables rather than needing their own tree-rendering logic.
function flattenForExport(divisions) {
  const out = [];
  for (const d of divisions) {
    for (const s of d.sections) {
      for (const dept of s.departments) {
        for (const it of dept.items) {
          out.push({
            Division: d.division, Section: s.section, Department: dept.department,
            Product: it.product, SKU: it.sku, Barcode: it.barcode,
            RSP: it.rsp, "Qty Sold": it.qty_sold, "Net Sale": it.net_sale, "Qty Left": it.qty_left,
          });
        }
      }
    }
  }
  return out;
}

export default function InventoryManagementHierarchySalesReport() {
  const [asOnDate, setAsOnDate] = useState(todayStr());
  const [dateFrom, setDateFrom] = useState(monthAgoStr());
  const [dateTo, setDateTo] = useState(todayStr());
  const [storeId, setStoreId] = useState("");
  const [storeOptions, setStoreOptions] = useState([]);
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [openDivisions, setOpenDivisions] = useState(() => new Set());
  const [openSections, setOpenSections] = useState(() => new Set());

  useEffect(() => {
    fetchReport("/hq/stores")
      .then((result) => {
        const flat = [];
        for (const s of result.data || []) {
          flat.push({ id: s.id, name: s.name });
          for (const b of s.branches || []) flat.push({ id: b.id, name: b.name });
        }
        setStoreOptions(flat);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true); setError("");
      try {
        const params = new URLSearchParams({ as_on_date: asOnDate, date_from: dateFrom, date_to: dateTo });
        if (storeId) params.set("store_id", storeId);
        const body = await fetchReport(`/inventory/hierarchy-sales-report?${params.toString()}`);
        if (!cancelled) setPayload(body);
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load this report.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [asOnDate, dateFrom, dateTo, storeId]);

  const divisions = useMemo(() => payload?.data || [], [payload]);
  const summary = payload?.summary || { divisions: 0, items: 0, total_qty_sold: 0, total_net_sale: 0, total_qty_left: 0 };
  const storeLabel = storeId ? (storeOptions.find((s) => s.id === storeId)?.name || "Selected store") : "All stores (Main Warehouse)";

  const toggle = (set, setter, key) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key); else next.add(key);
    setter(next);
  };

  const exportFile = (format) => {
    if (!divisions.length) return;
    setExporting(true);
    try {
      const rows = flattenForExport(divisions);
      const filename = `Division_Section_Sales_${dateFrom}_to_${dateTo}${storeId ? `_${storeLabel.replace(/\s+/g, "_")}` : ""}`;
      if (format === "excel") {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Hierarchy Sales");
        XLSX.writeFile(wb, `${filename}.xlsx`);
      } else {
        const doc = new jsPDF({ orientation: "landscape", format: "a3" });
        doc.setFontSize(14);
        doc.text(`Division / Section / Department Sales Report — ${storeLabel}`, 14, 14);
        doc.setFontSize(10);
        doc.text(`Qty left as on ${asOnDate}  |  Sales ${dateFrom} to ${dateTo}`, 14, 21);
        autoTable(doc, {
          startY: 27,
          columns: Object.keys(rows[0]).map((key) => ({ header: key, dataKey: key })),
          body: rows,
          styles: { fontSize: 7, cellPadding: 2, overflow: "linebreak" },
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

  return (
    <div className="p-6">
      <ReportHeader
        icon={FaSitemap}
        title="Division/Section Sales Report"
        subtitle="RSP, qty sold, net sale and qty left — rolled up by division, section and department."
      />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Qty sold in range" value={loading || error ? "—" : fmtNum(summary.total_qty_sold)} />
        <StatTile label="Net sale in range" value={loading || error ? "—" : fmtINR(summary.total_net_sale)} />
        <StatTile label="Qty left (as on date)" value={loading || error ? "—" : fmtNum(summary.total_qty_left)} />
        <StatTile label="Items covered" value={loading || error ? "—" : fmtNum(summary.items)} />
      </div>

      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-3">
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Store</span>
          <select value={storeId} onChange={(e) => setStoreId(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs">
            <option value="">All stores (Main Warehouse)</option>
            {storeOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Qty left as on</span>
          <input type="date" value={asOnDate} onChange={(e) => setAsOnDate(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Sales from</span>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <label className="text-xs">
          <span className="mb-1 block font-bold text-slate-500">Sales to</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs" />
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" disabled={exporting || !divisions.length} onClick={() => exportFile("excel")} className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            <FaFileExcel className="text-emerald-600" /> Excel
          </button>
          <button type="button" disabled={exporting || !divisions.length} onClick={() => exportFile("pdf")} className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
            <FaFilePdf className="text-rose-600" /> PDF
          </button>
        </div>
      </div>

      {error && <div className="mb-4"><ErrorState message={error} /></div>}

      {loading ? <LoadingState /> : (
        <SectionCard title="Division → Section → Department" subtitle={`${storeLabel} — click a row to expand`}>
          {divisions.length ? (
            <div className="max-h-[620px] overflow-auto rounded-xl border border-slate-100">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left font-bold uppercase tracking-wide text-slate-500">
                  <tr>
                    {["Division / Section / Department / Item", "RSP", "Qty Sold", "Net Sale", "Qty Left"].map((h) => (
                      <th key={h} className="whitespace-nowrap px-3 py-2">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {divisions.map((d) => {
                    const dKey = d.division;
                    const dOpen = openDivisions.has(dKey);
                    return (
                      <React.Fragment key={dKey}>
                        <tr className="cursor-pointer bg-indigo-50/60 hover:bg-indigo-50" onClick={() => toggle(openDivisions, setOpenDivisions, dKey)}>
                          <td className="flex items-center gap-1.5 px-3 py-2 font-black text-slate-800">
                            {dOpen ? <FaChevronDown size={10} /> : <FaChevronRight size={10} />} {d.division}
                          </td>
                          <td className="px-3 py-2">—</td>
                          <td className="px-3 py-2 font-bold">{fmtNum(d.qty_sold)}</td>
                          <td className="px-3 py-2 font-bold">{fmtINR(d.net_sale)}</td>
                          <td className="px-3 py-2 font-bold">{fmtNum(d.qty_left)}</td>
                        </tr>
                        {dOpen && d.sections.map((s) => {
                          const sKey = `${dKey}|${s.section}`;
                          const sOpen = openSections.has(sKey);
                          return (
                            <React.Fragment key={sKey}>
                              <tr className="cursor-pointer bg-slate-50 hover:bg-slate-100" onClick={() => toggle(openSections, setOpenSections, sKey)}>
                                <td className="flex items-center gap-1.5 py-2 pl-8 pr-3 font-bold text-slate-700">
                                  {sOpen ? <FaChevronDown size={9} /> : <FaChevronRight size={9} />} {s.section}
                                </td>
                                <td className="px-3 py-2">—</td>
                                <td className="px-3 py-2">{fmtNum(s.qty_sold)}</td>
                                <td className="px-3 py-2">{fmtINR(s.net_sale)}</td>
                                <td className="px-3 py-2">{fmtNum(s.qty_left)}</td>
                              </tr>
                              {sOpen && s.departments.map((dept) => (
                                <React.Fragment key={`${sKey}|${dept.department}`}>
                                  <tr className="bg-white">
                                    <td className="py-1.5 pl-14 pr-3 font-semibold text-slate-500">{dept.department}</td>
                                    <td className="px-3 py-1.5">—</td>
                                    <td className="px-3 py-1.5 text-slate-500">{fmtNum(dept.qty_sold)}</td>
                                    <td className="px-3 py-1.5 text-slate-500">{fmtINR(dept.net_sale)}</td>
                                    <td className="px-3 py-1.5 text-slate-500">{fmtNum(dept.qty_left)}</td>
                                  </tr>
                                  {dept.items.map((it) => (
                                    <tr key={it.barcode} className="hover:bg-slate-50/70">
                                      <td className="max-w-[260px] truncate py-1.5 pl-20 pr-3 text-slate-600">{it.product}</td>
                                      <td className="px-3 py-1.5 text-slate-500">{fmtINR(it.rsp)}</td>
                                      <td className="px-3 py-1.5 text-slate-500">{fmtNum(it.qty_sold)}</td>
                                      <td className="px-3 py-1.5 text-slate-500">{fmtINR(it.net_sale)}</td>
                                      <td className="px-3 py-1.5 text-slate-500">{fmtNum(it.qty_left)}</td>
                                    </tr>
                                  ))}
                                </React.Fragment>
                              ))}
                            </React.Fragment>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <EmptyState label="No stock/sales data matches these filters." />}
        </SectionCard>
      )}
    </div>
  );
}
