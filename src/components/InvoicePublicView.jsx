import { API_BASE_URL as APP_API_URL } from "../config/api.js";

// ─────────────────────────────────────────────────────────────────────────────
// InvoicePublicView.jsx
// Public page — no auth required. A customer opens this from the "View &
// download invoice" link/button in their POS invoice email and can review
// the bill and download it as a PDF. Backed by the public, auth-free
// GET /cashier/public/invoice/{token} endpoint, which only ever returns
// customer-facing fields (no cost price, no tenant/store internals).
//
// Router (App.jsx):
//   import InvoicePublicView from "./components/InvoicePublicView.jsx";
//   <Route path="/invoice/:token" element={<InvoicePublicView />} />
// ─────────────────────────────────────────────────────────────────────────────

import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import citimartLogo from "../assets/citimart-logo.jpeg?inline";

const API_BASE = APP_API_URL;
const BRAND = "#4F46E5";

const money = (v) => `Rs. ${Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function buildPdf(invoice) {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const business = invoice.business_heading;
  let offset = 0;
  if (business) {
    doc.addImage(citimartLogo, "JPEG", 40, 20, 125, 50);
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    [business.legal_name, business.address, `Helpline: ${business.helpline}`, `CIN: ${business.cin}`, `GSTIN: ${business.gstin}`].forEach((line, i) => doc.text(line, 40, 84 + i * 13));
    offset = 112;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(79, 70, 229);
  doc.text(invoice.store_name || "RMS Store", 40, 48 + offset);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(51, 65, 85);
  doc.text(`Invoice: ${invoice.invoice_no || "-"}`, 40, 68 + offset);
  doc.text(`Date: ${invoice.date || "-"}`, 40, 82 + offset);
  doc.text(`Paid by: ${invoice.payment_method || "Cash"}`, 40, 96 + offset);
  if (invoice.type === "return") {
    doc.setTextColor(190, 18, 60);
    doc.text(`Return against: ${invoice.original_invoice || "-"}`, 300, 68 + offset);
    doc.setTextColor(51, 65, 85);
  }

  let billedToY = 116 + offset;
  if (invoice.customer_name || invoice.customer_mobile || invoice.customer_email) {
    doc.setFont("helvetica", "bold");
    doc.text("Billed To:", 40, 112 + offset);
    doc.setFont("helvetica", "normal");
    const parts = [invoice.customer_name, invoice.customer_mobile, invoice.customer_email].filter(Boolean).join("  |  ");
    doc.text(parts, 100, 112 + offset);
    billedToY = 132 + offset;
  }

  autoTable(doc, {
    startY: billedToY,
    head: [["Item", "Barcode", "HSN", "Qty", "Rate", "GST %", "Amount"]],
    body: invoice.items.map((it) => [
      it.name, it.barcode || "-", it.hsn || "-", it.qty, money(it.price), `${it.gst || 0}%`, money(Math.abs(it.total)),
    ]),
    styles: { font: "helvetica", fontSize: 9, cellPadding: 6 },
    headStyles: { fillColor: [238, 242, 255], textColor: [49, 46, 129] },
    columnStyles: { 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } },
    margin: { left: 40, right: 40 },
  });

  const summary = invoice.summary || {};
  const rows = [
    ["Total sale", money(summary.total_sale)],
    ...(summary.total_savings > 0 ? [["Total savings", `- ${money(summary.total_savings)}`]] : []),
    ["Taxable amount", money(summary.taxable_amount)],
    ...(summary.igst_amount > 0
      ? [["IGST", money(summary.igst_amount)]]
      : [["CGST", money(summary.cgst_amount)], ["SGST", money(summary.sgst_amount)]]),
    ["Total GST", money(summary.total_gst)],
    ["Round off", money(summary.round_off)],
  ];
  let y = (doc.lastAutoTable?.finalY || 116) + 24;
  doc.setFontSize(9);
  rows.forEach(([label, value]) => {
    doc.text(label, 380, y);
    doc.text(value, 555, y, { align: "right" });
    y += 16;
  });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(invoice.type === "return" ? "Credit note amount" : "Net payable", 380, y + 6);
  doc.text(money(summary.net_payable), 555, y + 6, { align: "right" });
  y += 24;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  if (invoice.type === "return") {
    if (summary.exchange_credit_applied > 0) {
      doc.text("Credit applied to new purchase", 380, y);
      doc.text(money(summary.exchange_credit_applied), 555, y, { align: "right" });
      y += 16;
    }
    if (summary.exchange_refund_due > 0) {
      doc.text("Refunded to customer", 380, y);
      doc.text(money(summary.exchange_refund_due), 555, y, { align: "right" });
      y += 16;
    }
    if (!summary.exchange_credit_applied && !summary.exchange_refund_due) {
      doc.text("Refunded to customer", 380, y);
      doc.text(money(summary.net_payable), 555, y, { align: "right" });
      y += 16;
    }
  } else {
    doc.text("Amount paid", 380, y);
    doc.text(money(summary.paid_amount), 555, y, { align: "right" });
    y += 16;
    if (summary.change_return > 0) {
      doc.text("Change returned", 380, y);
      doc.text(money(summary.change_return), 555, y, { align: "right" });
      y += 16;
    }
  }
  y += 6;

  // GST Summary -- rate-wise breakdown, same grouping as the web view/print receipt.
  const totalSale = invoice.items.reduce((a, i) => a + Math.abs(i.total), 0);
  const rates = Array.from(new Set(invoice.items.map((i) => Number(i.gst || 0)))).sort((a, b) => a - b);
  if (rates.length) {
    const gstBody = rates.map((rate) => {
      const inBkt = invoice.items.filter((i) => Number(i.gst || 0) === rate);
      const total = inBkt.reduce((a, i) => a + Math.abs(i.total), 0);
      const share = totalSale > 0 ? total / totalSale : 0;
      const taxable = (summary.taxable_amount || 0) * share;
      const gst = (taxable * rate) / 100;
      return [`GST ${rate}%`, money(taxable), money(gst / 2), money(gst / 2), money(gst)];
    });
    autoTable(doc, {
      startY: y,
      head: [["Description", "Taxable", "CGST", "SGST", "Amount"]],
      body: gstBody,
      foot: [["Totals", money(summary.taxable_amount), money(summary.cgst_amount), money(summary.sgst_amount), money(summary.total_gst)]],
      styles: { font: "helvetica", fontSize: 8, cellPadding: 5 },
      headStyles: { fillColor: [248, 250, 252], textColor: [71, 85, 105] },
      footStyles: { fillColor: [255, 255, 255], textColor: [15, 23, 42], fontStyle: "bold" },
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } },
      margin: { left: 40, right: 40 },
    });
  }

  // Terms & Conditions — printed on every downloaded invoice, right above the footer.
  const tcY = (doc.lastAutoTable?.finalY || y) + 20;
  const termsStartY = tcY > 660 ? (doc.addPage(), 40) : tcY;
  const storeLabel = invoice.store_name || "this store";
  const terms = [
    `1. Exchange only: Products purchased from ${storeLabel} can be exchanged only for products of the same brand, purchased from ${storeLabel}'s own stores. Products from other brands or retailers will not be accepted.`,
    "2. Exchange window: Exchange requests must be raised within the period displayed in-store/on the receipt from the date of purchase.",
    "3. Condition: Items must be unused, unwashed and unaltered, with original tags, packaging and this invoice presented at the time of exchange.",
    "4. No cash refunds: Eligible returns are processed as store credit or exchange only, unless required otherwise by law.",
    "5. Final sale: Items marked as sale, clearance or discounted may not be eligible for return or exchange, except in case of a manufacturing defect.",
    "6. This invoice is required for any exchange, warranty or service claim and should be retained by the customer.",
  ];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(51, 65, 85);
  doc.text("Terms & Conditions", 40, termsStartY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  let termsY = termsStartY + 16;
  terms.forEach((line) => {
    const wrapped = doc.splitTextToSize(line, 515);
    doc.text(wrapped, 40, termsY);
    termsY += wrapped.length * 11 + 4;
  });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text("This is a system-generated invoice from RMS.", 40, Math.max(termsY + 10, 800));

  doc.save(`${invoice.invoice_no || "invoice"}.pdf`);
}

export default function InvoicePublicView() {
  const { token } = useParams();
  const [invoice, setInvoice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!token) { setError("Invalid link."); setLoading(false); return; }
    fetch(`${API_BASE}/cashier/public/invoice/${token}`)
      .then((r) => r.json().then((j) => ({ ok: r.ok, ...j })))
      .then((j) => {
        if (!j.ok) setError(j.detail || "This invoice link is invalid or has expired.");
        else setInvoice(j.data);
      })
      .catch(() => setError("Network error. Please try again."))
      .finally(() => setLoading(false));
  }, [token]);

  const handleDownload = () => {
    if (!invoice) return;
    setDownloading(true);
    try { buildPdf(invoice); } finally { setDownloading(false); }
  };

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#F8FAFC", fontFamily: "system-ui, sans-serif", color: "#64748B" }}>
        Loading your invoice…
      </div>
    );
  }

  if (error || !invoice) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "#F8FAFC", fontFamily: "system-ui, sans-serif", padding: 20 }}>
        <div style={{ maxWidth: 420, textAlign: "center", background: "#fff", border: "1px solid #FECACA", borderRadius: 16, padding: 28 }}>
          <p style={{ fontSize: 15, fontWeight: 700, color: "#DC2626", margin: "0 0 6px" }}>Couldn't load this invoice</p>
          <p style={{ fontSize: 13, color: "#64748B", margin: 0 }}>{error}</p>
        </div>
      </div>
    );
  }

  const summary = invoice.summary || {};
  const isReturn = invoice.type === "return";

  // Rate-wise GST Summary -- same grouping logic as the in-store print
  // receipt (CashierPOS.jsx's handlePrint), so the emailed/WhatsApp'd copy
  // shows the identical CGST/SGST breakdown a tax invoice is expected to
  // carry, not just one lump "Total GST" figure.
  const totalSale = (invoice.items || []).reduce((a, i) => a + Math.abs(i.total), 0);
  const rates = Array.from(new Set((invoice.items || []).map((i) => Number(i.gst || 0)))).sort((a, b) => a - b);
  const gstRows = rates.map((rate) => {
    const inBkt = invoice.items.filter((i) => Number(i.gst || 0) === rate);
    const total = inBkt.reduce((a, i) => a + Math.abs(i.total), 0);
    const share = totalSale > 0 ? total / totalSale : 0;
    const taxable = (summary.taxable_amount || 0) * share;
    const gst = (taxable * rate) / 100;
    return { rate, taxable, cgst: gst / 2, sgst: gst / 2, gst };
  });

  return (
    <div style={{ minHeight: "100vh", background: "#F1F5F9", fontFamily: "system-ui, sans-serif", padding: "32px 16px" }}>
      <div style={{ maxWidth: 720, margin: "0 auto" }}>
        {/* Card */}
        <div style={{ background: "#fff", borderRadius: 20, overflow: "hidden", boxShadow: "0 8px 30px rgba(15,23,42,0.08)", border: "1px solid #E2E8F0" }}>
          {/* Header */}
          <div style={{ background: `linear-gradient(135deg, ${BRAND}, #7C3AED)`, padding: "26px 28px", color: "#fff" }}>
            <p style={{ margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", opacity: 0.85 }}>
              {isReturn ? "Return Invoice" : "Invoice"}
            </p>
            {invoice.business_heading && <div style={{ marginTop: 10 }}>
              <img src={citimartLogo} alt={`${invoice.business_heading.name} - ${invoice.business_heading.tagline}`} style={{ display: "block", width: "auto", maxWidth: 160, height: "auto", margin: "0 auto", background: "#fff", borderRadius: 6 }} />
              <p style={{ margin: "4px 0", fontSize: 13, lineHeight: 1.5 }}>
                ({invoice.business_heading.legal_name})<br />{invoice.business_heading.address}<br />
                Helpline: {invoice.business_heading.helpline}<br />CIN: {invoice.business_heading.cin}<br />GSTIN: {invoice.business_heading.gstin}
              </p>
            </div>}
            <h2 style={{ margin: "12px 0 0", fontSize: 21, fontWeight: 800 }}>{invoice.store_name || "RMS Store"}</h2>
          </div>

          {/* Meta */}
          <div style={{ padding: "22px 28px", borderBottom: "1px solid #F1F5F9", display: "flex", flexWrap: "wrap", gap: 18, justifyContent: "space-between" }}>
            <div>
              <p style={{ margin: "0 0 4px", fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>Invoice No.</p>
              <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0F172A", fontFamily: "monospace" }}>{invoice.invoice_no}</p>
            </div>
            <div>
              <p style={{ margin: "0 0 4px", fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>Date</p>
              <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0F172A" }}>{invoice.date}</p>
            </div>
            <div>
              <p style={{ margin: "0 0 4px", fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>Paid By</p>
              <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#0F172A" }}>{invoice.payment_method || "Cash"}</p>
            </div>
            {isReturn && invoice.original_invoice && (
              <div>
                <p style={{ margin: "0 0 4px", fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>Against</p>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#BE123C", fontFamily: "monospace" }}>{invoice.original_invoice}</p>
              </div>
            )}
          </div>

          {/* Billed To -- only shown if the customer actually gave at least one of these at billing */}
          {(invoice.customer_name || invoice.customer_mobile || invoice.customer_email) && (
            <div style={{ padding: "18px 28px", borderBottom: "1px solid #F1F5F9" }}>
              <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>Billed To</p>
              {invoice.customer_name && <p style={{ margin: "0 0 2px", fontSize: 14, fontWeight: 700, color: "#0F172A" }}>{invoice.customer_name}</p>}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
                {invoice.customer_mobile && <p style={{ margin: 0, fontSize: 13, color: "#64748B" }}>{invoice.customer_mobile}</p>}
                {invoice.customer_email && <p style={{ margin: 0, fontSize: 13, color: "#64748B" }}>{invoice.customer_email}</p>}
              </div>
            </div>
          )}

          {/* Items */}
          <div style={{ padding: "20px 28px", overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 560 }}>
              <thead>
                <tr style={{ background: "#EEF2FF" }}>
                  <th style={{ padding: "9px 10px", textAlign: "left", fontSize: 11, fontWeight: 700, color: "#312E81" }}>Item</th>
                  <th style={{ padding: "9px 10px", textAlign: "left", fontSize: 11, fontWeight: 700, color: "#312E81" }}>Barcode</th>
                  <th style={{ padding: "9px 10px", textAlign: "left", fontSize: 11, fontWeight: 700, color: "#312E81" }}>HSN</th>
                  <th style={{ padding: "9px 10px", textAlign: "right", fontSize: 11, fontWeight: 700, color: "#312E81" }}>Qty</th>
                  <th style={{ padding: "9px 10px", textAlign: "right", fontSize: 11, fontWeight: 700, color: "#312E81" }}>Rate</th>
                  <th style={{ padding: "9px 10px", textAlign: "right", fontSize: 11, fontWeight: 700, color: "#312E81" }}>GST %</th>
                  <th style={{ padding: "9px 10px", textAlign: "right", fontSize: 11, fontWeight: 700, color: "#312E81" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {invoice.items.map((it, i) => (
                  <tr key={i} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "9px 10px", color: "#334155" }}>{it.name}</td>
                    <td style={{ padding: "9px 10px", color: "#64748B", fontFamily: "monospace", fontSize: 11 }}>{it.barcode || "-"}</td>
                    <td style={{ padding: "9px 10px", color: "#64748B" }}>{it.hsn || "-"}</td>
                    <td style={{ padding: "9px 10px", textAlign: "right", color: "#334155" }}>{it.qty}</td>
                    <td style={{ padding: "9px 10px", textAlign: "right", color: "#334155" }}>{money(it.price)}</td>
                    <td style={{ padding: "9px 10px", textAlign: "right", color: "#334155" }}>{it.gst || 0}%</td>
                    <td style={{ padding: "9px 10px", textAlign: "right", color: "#0F172A", fontWeight: 600 }}>{money(Math.abs(it.total))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Summary */}
          <div style={{ padding: "0 28px 24px", display: "flex", justifyContent: "flex-end" }}>
            <div style={{ width: "100%", maxWidth: 280 }}>
              <SummaryRow label="Total sale" value={money(summary.total_sale)} />
              {summary.total_savings > 0 && <SummaryRow label="Total savings" value={`- ${money(summary.total_savings)}`} />}
              <SummaryRow label="Taxable amount" value={money(summary.taxable_amount)} />
              {summary.igst_amount > 0 ? (
                <SummaryRow label="IGST" value={money(summary.igst_amount)} />
              ) : (
                <>
                  <SummaryRow label="CGST" value={money(summary.cgst_amount)} />
                  <SummaryRow label="SGST" value={money(summary.sgst_amount)} />
                </>
              )}
              <SummaryRow label="Total GST" value={money(summary.total_gst)} />
              <SummaryRow label="Round off" value={money(summary.round_off)} />
              <div style={{ marginTop: 8, paddingTop: 10, borderTop: "1.5px solid #E2E8F0", display: "flex", justifyContent: "space-between" }}>
                <span style={{ fontSize: 15, fontWeight: 800, color: "#0F172A" }}>{isReturn ? "Credit note amount" : "Net payable"}</span>
                <span style={{ fontSize: 15, fontWeight: 800, color: BRAND }}>{money(summary.net_payable)}</span>
              </div>
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed #E2E8F0" }}>
                {isReturn ? (
                  <>
                    {summary.exchange_credit_applied > 0 && (
                      <SummaryRow label="Credit applied to new purchase" value={money(summary.exchange_credit_applied)} />
                    )}
                    {summary.exchange_refund_due > 0 && (
                      <SummaryRow label="Refunded to customer" value={money(summary.exchange_refund_due)} />
                    )}
                    {!summary.exchange_credit_applied && !summary.exchange_refund_due && (
                      <SummaryRow label="Refunded to customer" value={money(summary.net_payable)} />
                    )}
                  </>
                ) : (
                  <>
                    <SummaryRow label="Amount paid" value={money(summary.paid_amount)} />
                    {summary.change_return > 0 && <SummaryRow label="Change returned" value={money(summary.change_return)} />}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* GST Summary — rate-wise breakdown, same as the printed receipt */}
          {gstRows.length > 0 && (
            <div style={{ padding: "0 28px 24px" }}>
              <p style={{ margin: "0 0 8px", fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>GST Summary</p>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 420 }}>
                  <thead>
                    <tr style={{ background: "#F8FAFC" }}>
                      <th style={{ padding: "7px 8px", textAlign: "left", fontWeight: 700, color: "#475569" }}>Description</th>
                      <th style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#475569" }}>Taxable</th>
                      <th style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#475569" }}>CGST</th>
                      <th style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#475569" }}>SGST</th>
                      <th style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#475569" }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gstRows.map((row) => (
                      <tr key={row.rate} style={{ borderTop: "1px solid #F1F5F9" }}>
                        <td style={{ padding: "7px 8px", color: "#334155" }}>GST {row.rate}%</td>
                        <td style={{ padding: "7px 8px", textAlign: "right", color: "#334155" }}>{money(row.taxable)}</td>
                        <td style={{ padding: "7px 8px", textAlign: "right", color: "#334155" }}>{money(row.cgst)}</td>
                        <td style={{ padding: "7px 8px", textAlign: "right", color: "#334155" }}>{money(row.sgst)}</td>
                        <td style={{ padding: "7px 8px", textAlign: "right", color: "#0F172A", fontWeight: 600 }}>{money(row.gst)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ borderTop: "1.5px solid #E2E8F0" }}>
                      <td style={{ padding: "7px 8px", fontWeight: 700, color: "#0F172A" }}>Totals</td>
                      <td style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#0F172A" }}>{money(summary.taxable_amount)}</td>
                      <td style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#0F172A" }}>{money(summary.cgst_amount)}</td>
                      <td style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#0F172A" }}>{money(summary.sgst_amount)}</td>
                      <td style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, color: "#0F172A" }}>{money(summary.total_gst)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Terms & Conditions */}
          <div style={{ padding: "0 28px 20px" }}>
            <p style={{ margin: "0 0 8px", fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>Terms &amp; Conditions</p>
            <ol style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, color: "#64748B", lineHeight: 1.6 }}>
              <li>Exchange only: Products purchased from {invoice.store_name || "this store"} can be exchanged only for products of the same brand, purchased from {invoice.store_name || "this store"}'s own stores. Products from other brands or retailers will not be accepted.</li>
              <li>Exchange window: Exchange requests must be raised within the period displayed in-store/on the receipt from the date of purchase.</li>
              <li>Condition: Items must be unused, unwashed and unaltered, with original tags, packaging and this invoice presented at the time of exchange.</li>
              <li>No cash refunds: Eligible returns are processed as store credit or exchange only, unless required otherwise by law.</li>
              <li>Final sale: Items marked as sale, clearance or discounted may not be eligible for return or exchange, except in case of a manufacturing defect.</li>
              <li>This invoice is required for any exchange, warranty or service claim and should be retained by the customer.</li>
            </ol>
          </div>

          {/* Download */}
          <div style={{ padding: "0 28px 28px" }}>
            <button
              onClick={handleDownload}
              disabled={downloading}
              style={{
                width: "100%", height: 46, borderRadius: 12, border: "none",
                background: BRAND, color: "#fff", fontSize: 14, fontWeight: 700,
                cursor: downloading ? "not-allowed" : "pointer", opacity: downloading ? 0.7 : 1,
              }}
            >
              {downloading ? "Preparing…" : "Download PDF"}
            </button>
          </div>
        </div>

        <p style={{ textAlign: "center", fontSize: 12, color: "#94A3B8", marginTop: 16 }}>
          This is a system-generated invoice from RMS.
        </p>
      </div>
    </div>
  );
}

function SummaryRow({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
      <span style={{ fontSize: 13, color: "#64748B" }}>{label}</span>
      <span style={{ fontSize: 13, color: "#334155", fontWeight: 600 }}>{value}</span>
    </div>
  );
}
