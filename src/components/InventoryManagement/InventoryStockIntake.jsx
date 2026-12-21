import React, { useState } from "react";
import { FaBoxOpen, FaTimes, FaDownload, FaCheckCircle, FaExclamationTriangle, FaFileUpload } from "react-icons/fa";
import { API_BASE_URL as APP_API_URL } from "../../config/api.js";

const API = APP_API_URL;

function getAdminToken() {
  return (
    localStorage.getItem("admin_token")  ||
    localStorage.getItem("access_token") ||
    localStorage.getItem("token")        ||
    ""
  );
}

// Optional, additional way to bring NEW stock in: same column shape as the
// Forecast & Analytics Stock Snapshot file (Barcode + a closing-quantity
// column), but here you pick ONE destination store and the quantity is
// ADDED to both central warehouse stock AND that store's stock — never set
// or overwritten — so it's immediately sellable at that store's Cashier POS.
export default function InventoryStockIntake({ onClose, onImported }) {
  const [step, setStep] = useState("upload"); // upload | review | done
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [stores, setStores] = useState([]);
  const [storeId, setStoreId] = useState("");
  const [storesLoaded, setStoresLoaded] = useState(false);
  const [result, setResult] = useState(null);

  const headers = { Authorization: `Bearer ${getAdminToken()}` };

  const loadStores = async () => {
    try {
      const res = await fetch(`${API}/inventory/stock-intake/stores`, { headers });
      const data = await res.json().catch(() => ({}));
      const rows = data.stores || [];
      setStores(rows);
      if (rows.length === 1) setStoreId(rows[0].id);
    } catch {
      // Store dropdown just stays empty — commit will refuse without one.
    } finally {
      setStoresLoaded(true);
    }
  };

  const [summary, setSummary] = useState(null);

  const rowsForApi = (rows) => rows.map((row) => {
    const { errors: _errors, row_no: _rowNo, is_new_product: _isNew, store_id: _sid, store_name: _sname, needs_default_store: _nds, ...rest } = row;
    return rest;
  });

  const handleUpload = async () => {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`${API}/inventory/stock-intake/preview`, { method: "POST", headers, body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Could not read this file.");
      setPreview(data);
      setSummary(data.summary || null);
      if (!storesLoaded) await loadStores();
      setStep("review");
    } catch (e) {
      setError(e.message || "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  // Called whenever the default store changes, so the "which store gets
  // what" breakdown stays accurate for rows that have no location of their
  // own in the file and fall back to this choice.
  const refreshResolution = async (nextStoreId) => {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API}/inventory/stock-intake/resolve`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ default_store_id: nextStoreId || null, rows: rowsForApi(preview.rows) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Could not resolve stores.");
      setPreview(p => ({ ...p, rows: data.rows, needs_default_store: data.needs_default_store, valid_rows: data.valid_rows, error_rows: data.error_rows }));
      setSummary(data.summary || null);
    } catch (e) {
      setError(e.message || "Could not resolve stores.");
    } finally {
      setBusy(false);
    }
  };

  const handleStoreChange = (value) => {
    setStoreId(value);
    refreshResolution(value);
  };

  const handleCommit = async () => {
    if (!preview) return;
    const validRows = preview.rows.filter(r => !r.errors.length);
    if (!validRows.length) return;
    if (preview.needs_default_store && !storeId) {
      setError("Some rows have no store in the file — pick a default store for them.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API}/inventory/stock-intake/commit`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          default_store_id: storeId || null,
          rows: rowsForApi(validRows),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Import failed.");
      setResult(data);
      setStep("done");
      onImported?.();
    } catch (e) {
      setError(e.message || "Import failed.");
    } finally {
      setBusy(false);
    }
  };

  const validCount = preview?.rows?.filter(r => !r.errors.length).length || 0;
  const errorCount = preview?.rows?.filter(r => r.errors.length).length || 0;

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(15,23,42,0.6)", backdropFilter: "blur(2px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={onClose}>
      <div style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 820, maxHeight: "88vh", display: "flex", flexDirection: "column", boxShadow: "0 24px 64px rgba(0,0,0,0.2)", border: "1px solid #e2e8f0" }} onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 22px", borderBottom: "1px solid #f1f5f9" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: "#ECFDF5", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <FaBoxOpen style={{ color: "#059669" }} />
            </div>
            <div>
              <p style={{ fontWeight: 700, fontSize: 15, color: "#0f172a", margin: 0 }}>Add New Stock to a Store</p>
              <p style={{ fontSize: 12, color: "#64748b", margin: "2px 0 0" }}>Upload a Stock-Snapshot-style file — quantities are ADDED to central warehouse + the store you pick</p>
            </div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#94a3b8", fontSize: 16 }}><FaTimes /></button>
        </div>

        {/* Body */}
        <div style={{ padding: 22, overflowY: "auto", flex: 1 }}>
          {error && (
            <div style={{ marginBottom: 16, padding: "10px 14px", borderRadius: 10, background: "#FEF2F2", border: "1px solid #FECACA", color: "#B91C1C", fontSize: 13 }}>
              {error}
            </div>
          )}

          {step === "upload" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <a
                href={`${API}/inventory/stock-intake/template`}
                style={{ display: "inline-flex", alignItems: "center", gap: 8, alignSelf: "flex-start", padding: "8px 14px", borderRadius: 10, border: "1px solid #A7F3D0", background: "#ECFDF5", color: "#059669", fontSize: 13, fontWeight: 600, textDecoration: "none" }}
              >
                <FaDownload /> Download CSV template
              </a>
              <p style={{ fontSize: 12.5, color: "#64748b", lineHeight: 1.6, margin: 0 }}>
                Same column set as the Forecast &amp; Analytics Stock Snapshot file — <strong>Source Site / Locname, Barcode, Item Code, Division, Section, Department, Vendor, HSN Code, Standard Rate, Last Inward Rate, RSP, MRP, WSP, UOM, Closing Qty</strong> are all recognised, so you can usually drop that same export in as-is.
                Only <strong>Barcode/Item Code</strong> and <strong>Closing Qty</strong> are required. Add <strong>PRODUCT_NAME</strong> (not part of the Stock Snapshot file, but needed here) for any barcode that doesn't exist in your catalogue yet.
              </p>
              <p style={{ fontSize: 12.5, color: "#64748b", lineHeight: 1.6, margin: 0 }}>
                If a row's <strong>Source Site / Locname</strong> names one of your real stores, that row goes to that store. If it names the warehouse/HQ, it only adds to central. If it's blank, it falls back to the default store you'll pick on the next screen — so one file can cover several stores at once.
              </p>
              <p style={{ fontSize: 12.5, color: "#64748b", lineHeight: 1.6, margin: 0 }}>
                Every row's quantity is <strong>added</strong> to central warehouse stock, plus the store it resolves to — existing stock for every other product, in every other store, is left completely untouched.
              </p>
              <label style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: "36px 16px", borderRadius: 14, border: "2px dashed #CBD5E1", background: "#F8FAFC", cursor: "pointer" }}>
                <FaFileUpload style={{ fontSize: 26, color: "#94A3B8" }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: "#334155" }}>{file ? file.name : "Click to choose a CSV or Excel file"}</span>
                <input type="file" accept=".csv,.xlsx,.xls" style={{ display: "none" }} onChange={e => setFile(e.target.files?.[0] || null)} />
              </label>
              <button
                onClick={handleUpload}
                disabled={!file || busy}
                style={{ alignSelf: "flex-end", padding: "10px 20px", borderRadius: 10, border: "none", background: !file || busy ? "#A7F3D0" : "#059669", color: "#fff", fontSize: 13, fontWeight: 700, cursor: !file || busy ? "not-allowed" : "pointer" }}
              >
                {busy ? "Reading…" : "Preview"}
              </button>
            </div>
          )}

          {step === "review" && preview && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 20, fontSize: 12, fontWeight: 700, background: "#ECFDF5", color: "#059669", border: "1px solid #A7F3D0" }}>
                  <FaCheckCircle /> {validCount} ready to add
                </span>
                {errorCount > 0 && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 20, fontSize: 12, fontWeight: 700, background: "#FEF2F2", color: "#B91C1C", border: "1px solid #FECACA" }}>
                    <FaExclamationTriangle /> {errorCount} skipped (fix and re-upload if needed)
                  </span>
                )}
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: "#475569", display: "block", marginBottom: 6 }}>
                  Default store {preview.needs_default_store ? <span style={{ color: "#B91C1C" }}>— required for rows with no store in the file</span> : <span style={{ color: "#94A3B8", fontWeight: 500 }}>(only used for rows with no store in the file)</span>}
                </label>
                <select value={storeId} onChange={e => handleStoreChange(e.target.value)} style={{ width: "100%", padding: "9px 12px", borderRadius: 10, border: "1px solid #CBD5E1", fontSize: 13 }}>
                  <option value="">Select a store…</option>
                  {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>

              {summary && (summary.by_store?.length > 0) && (
                <div style={{ border: "1px solid #A7F3D0", background: "#ECFDF5", borderRadius: 10, padding: 14 }}>
                  <p style={{ fontSize: 12.5, fontWeight: 700, color: "#065F46", margin: "0 0 8px" }}>
                    Before you commit — exactly where this stock is going:
                  </p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {summary.by_store.map(s => (
                      <div key={s.store_id || "central"} style={{ fontSize: 12.5 }}>
                        <strong style={{ color: "#0f172a" }}>{s.store_name}</strong>
                        <span style={{ color: "#059669", fontWeight: 700 }}> +{s.total_qty}</span>
                        <span style={{ color: "#64748b" }}> — {s.items.map(it => `${it.product_name} (+${it.qty})`).join(", ")}</span>
                      </div>
                    ))}
                  </div>
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed #A7F3D0", fontSize: 12.5 }}>
                    <strong style={{ color: "#0f172a" }}>Central Warehouse / HQ</strong>
                    <span style={{ color: "#059669", fontWeight: 700 }}> +{summary.central_grand_total}</span>
                    <span style={{ color: "#64748b" }}> total across all products in this file</span>
                  </div>
                </div>
              )}

              <div style={{ maxHeight: 360, overflow: "auto", border: "1px solid #E2E8F0", borderRadius: 10 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                  <thead style={{ position: "sticky", top: 0, background: "#F8FAFC" }}>
                    <tr>
                      <th style={{ textAlign: "left", padding: "8px 10px" }}>Row</th>
                      <th style={{ textAlign: "left", padding: "8px 10px" }}>Barcode</th>
                      <th style={{ textAlign: "left", padding: "8px 10px" }}>Product</th>
                      <th style={{ textAlign: "right", padding: "8px 10px" }}>Qty</th>
                      <th style={{ textAlign: "left", padding: "8px 10px" }}>Store</th>
                      <th style={{ textAlign: "left", padding: "8px 10px" }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map(r => (
                      <tr key={r.row_no} style={{ borderTop: "1px solid #F1F5F9", background: r.errors.length ? "#FEF2F2" : "transparent" }}>
                        <td style={{ padding: "7px 10px", color: "#94A3B8" }}>{r.row_no}</td>
                        <td style={{ padding: "7px 10px", color: "#334155" }}>{r.barcode || <em style={{ color: "#94A3B8" }}>—</em>}</td>
                        <td style={{ padding: "7px 10px", fontWeight: 600, color: "#0f172a" }}>
                          {r.product_name || <em style={{ color: "#94A3B8" }}>—</em>}
                          {r.is_new_product && (
                            <span style={{ marginLeft: 6, padding: "1px 6px", borderRadius: 8, fontSize: 10, fontWeight: 700, background: "#DBEAFE", color: "#1D4ED8" }}>
                              New product
                            </span>
                          )}
                        </td>
                        <td style={{ padding: "7px 10px", textAlign: "right" }}>{r.qty}</td>
                        <td style={{ padding: "7px 10px", color: r.needs_default_store ? "#B45309" : "#334155" }}>
                          {r.needs_default_store ? "Pick default store" : r.store_name}
                        </td>
                        <td style={{ padding: "7px 10px", color: r.errors.length ? "#B91C1C" : "#059669" }}>
                          {r.errors.length ? r.errors.join("; ") : "OK"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                <button onClick={() => { setStep("upload"); setPreview(null); setFile(null); setSummary(null); }} style={{ padding: "9px 16px", borderRadius: 10, border: "1px solid #E2E8F0", background: "#fff", fontSize: 13, fontWeight: 600, color: "#374151", cursor: "pointer" }}>
                  Back
                </button>
                <button
                  onClick={handleCommit}
                  disabled={busy || !validCount || (preview.needs_default_store && !storeId)}
                  style={{ padding: "9px 20px", borderRadius: 10, border: "none", background: busy || !validCount || (preview.needs_default_store && !storeId) ? "#A7F3D0" : "#059669", color: "#fff", fontSize: 13, fontWeight: 700, cursor: busy || !validCount || (preview.needs_default_store && !storeId) ? "not-allowed" : "pointer" }}
                >
                  {busy ? "Adding…" : `Add ${validCount} item${validCount === 1 ? "" : "s"}`}
                </button>
              </div>
            </div>
          )}

          {step === "done" && result && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "20px 0" }}>
              <div style={{ width: 52, height: 52, borderRadius: 16, background: "#ECFDF5", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <FaCheckCircle style={{ color: "#059669", fontSize: 24 }} />
              </div>
              <p style={{ fontWeight: 700, fontSize: 15, color: "#0f172a", margin: 0 }}>{result.applied} item{result.applied === 1 ? "" : "s"} added — central warehouse +{result.summary?.central_grand_total ?? ""}</p>
              {result.summary?.by_store?.map(s => (
                <p key={s.store_id || "central"} style={{ fontSize: 12.5, color: "#334155", margin: 0 }}>{s.store_name}: +{s.total_qty}</p>
              ))}
              {result.created_products?.length > 0 && <p style={{ fontSize: 12.5, color: "#1D4ED8", margin: 0 }}>{result.created_products.length} new product{result.created_products.length === 1 ? "" : "s"} created.</p>}
              {result.skipped > 0 && <p style={{ fontSize: 12.5, color: "#B91C1C", margin: 0 }}>{result.skipped} row{result.skipped === 1 ? "" : "s"} skipped — see errors above before re-uploading them separately.</p>}
              <button onClick={onClose} style={{ padding: "9px 22px", borderRadius: 10, border: "none", background: "#059669", color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                Done
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
