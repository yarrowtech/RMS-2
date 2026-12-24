



/**
 * BarcodeStickerPrint.jsx — BOLD READABLE VERSION
 *
 * Bigger fonts, less barcode height, more text space.
 * Label: 38×38mm = 144×144px
 * Roll: 2 labels side by side, page = 79×38mm
 *
 * NOTE: the skipped/overlapping label issue on the GT800 turned out to be
 * a gap-sensor calibration drift on the printer itself, not a CSS page
 * size problem (this is a known issue on this printer family — see Zebra's
 * support docs on "extra blank label" issues). Recalibrate the printer
 * (hold Feed while powering on until the LED finishes its blink sequence)
 * and use the simple, one-physical-row-per-page approach below.
 */

import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import ReactDOM from "react-dom";
import {
  buildEplJob, requestPrinterDevice, getRememberedPrinters, openRememberedPrinter, sendEplToDevice,
  getAgentPrinters, sendEplToLocalAgent,
} from "../lib/eplLabelPrint.js";

function useJsBarcode() {
  const [ready, setReady] = useState(!!window.JsBarcode);
  useEffect(() => {
    if (window.JsBarcode) { setReady(true); return; }
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/jsbarcode/3.11.6/JsBarcode.all.min.js";
    s.async = true;
    s.onload = () => setReady(true);
    document.head.appendChild(s);
  }, []);
  return ready;
}

function extractBaseName(raw = "") {
  return (raw.split("|")[0] || raw).trim();
}
function toAging(dateStr = "") {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  return `${String(d.getMonth()+1).padStart(2,"0")}/${String(d.getFullYear()).slice(-2)}`;
}
// Bars-only sizing for JsBarcode. A longer value with a variant suffix
// like "R5290968-L-MULTI" needs thinner bar modules to fit the same
// width as a short one -- bars can go fairly thin and still scan fine.
// `labelScale` additionally scales for whatever paper size the user
// picked (see PAPER_PRESETS) so a bigger label gets proportionally
// bigger bars instead of the same fixed-size ones floating in extra
// empty space.
//
// IMPORTANT: this is bars only -- see barcodeTextSizeFor for the
// separate human-readable number underneath. They used to be rendered
// together as one JsBarcode SVG (displayValue:true) which is then
// uniformly stretched via viewBox to fill the label's width -- but that
// meant making the baked-in text bigger also made the *whole image*
// wider, which then got scaled back down to fit the same space,
// cancelling the increase out. Rendering the number as separate plain
// text outside that scaled image is the only way to size it
// independently of the bars.
function barcodeSizingFor(value = "", labelScale = 1) {
  const len = value.length || 1;
  const widthLenScale = len <= 12 ? 1 : Math.max(0.42, 12 / len);
  return { width: +(1.1 * widthLenScale * labelScale).toFixed(2) };
}
// The human-readable barcode number -- the fallback for when the
// scanner can't read it at all (a worn label, a bad angle), so it needs
// to stay legible/typeable regardless of barcode length. Shrinks only
// gently for a very long value, with a solid floor.
function barcodeTextSizeFor(value = "", labelScale = 1) {
  const len = value.length || 1;
  const lenScale = len <= 14 ? 1 : Math.max(0.75, 14 / len);
  return +Math.max(8.5 * labelScale, 10 * lenScale * labelScale).toFixed(1);
}

// Printer paper/roll presets -- width x height of ONE label, and how many
// labels sit side by side on the roll. "38x38 / 2-up" is the original
// fixed layout this component shipped with; the others are common
// thermal-label sizes. Persisted per-browser (one till might have a
// 38x38 roll loaded, another a 50x25 roll) rather than per-tenant, since
// it describes the physical stock in THIS printer, not a content choice.
const PAPER_PRESETS = [
  { key: "38x38x2", label: "38 × 38mm (2-up roll)",  w: 38, h: 38, perRow: 2 },
  { key: "50x25x2", label: "50 × 25mm (2-up roll)",  w: 50, h: 25, perRow: 2 },
  { key: "40x60x1", label: "40 × 60mm (1-up roll)",  w: 40, h: 60, perRow: 1 },
  { key: "50x50x1", label: "50 × 50mm (1-up roll)",  w: 50, h: 50, perRow: 1 },
  { key: "25x15x2", label: "25 × 15mm (2-up roll)",  w: 25, h: 15, perRow: 2 },
  { key: "custom",  label: "Custom size…",           w: 38, h: 38, perRow: 2 },
];
const PAPER_STORAGE_KEY = "rms_label_paper_size_v1";
const GAP_MM = 3; // physical gap between two labels on a roll, fixed regardless of label size
function mmToPx(mm) { return Math.round((mm / 25.4) * 96); }
function loadSavedPaper() {
  try {
    const saved = JSON.parse(localStorage.getItem(PAPER_STORAGE_KEY) || "null");
    if (saved && saved.w > 0 && saved.h > 0) return { w: saved.w, h: saved.h, perRow: saved.perRow === 1 ? 1 : 2 };
  } catch { /* ignore malformed localStorage value */ }
  return { w: 38, h: 38, perRow: 2 };
}
function formatSize(sz = "") {
  if (!sz) return "";
  if (/^\d+$/.test(String(sz).trim())) return String(sz).trim();
  const map = { small:"S", medium:"M", large:"L", "x-large":"XL", xl:"XL", xxl:"XXL", xs:"XS" };
  return map[sz.toLowerCase()] || String(sz).toUpperCase();
}
const DEFAULT_TEMPLATE_FIELDS = ["store_name", "barcode", "product_name", "design_no", "aging", "brand", "category", "mrp", "size"];
const EXTRA_FIELD_LABELS = { vendor:"Vendor", division:"Division", section:"Section", department:"Department", color:"Color" };
function normaliseTemplateFields(fields) {
  const selected = Array.isArray(fields) && fields.length ? fields : DEFAULT_TEMPLATE_FIELDS;
  return selected.includes("barcode") ? selected : ["barcode", ...selected];
}
function labelFields(item) {
  const skuRaw = (item.sku || "").toUpperCase();
  const sku = skuRaw.replace(/-[0-9A-Fa-f]{6}$/, "").slice(0, 18);
  const product = extractBaseName(item.name || item.product || "").toUpperCase().slice(0, 18);
  // GRN auto-creates a product with no real design number by minting
  // design_no = a stripped version of its own description (see grn_routes.py's
  // _style_group_design_no) -- so for those items design_no is often just the
  // product name again. Printing it as a second "DESIGN NO." line duplicates
  // the hero line for no reason; blank it out so the row gets skipped instead.
  let designNo = (item.design_no || item.style_no || sku || "").toUpperCase().slice(0, 18);
  if (designNo && designNo === product) designNo = "";
  return {
    bc:       item.barcode || "",
    product,
    designNo,
    aging:    item.aging || toAging(item.grn_date || ""),
    // Brand and Category each now get their own full-width line (see
    // "bold" kind below) instead of splitting one line 50/50, so there's
    // real room for a longer value -- cap generously here and let the
    // row's own CSS ellipsis (not a silent mid-word cut) handle anything
    // that's still too long for the physical label.
    brand:    (item.brand || item.vendor_name || "").toUpperCase().slice(0, 28),
    vendor:   (item.vendor_name || "").toUpperCase().slice(0, 28),
    division: (item.division || "").toUpperCase().slice(0, 28),
    section:  (item.section || "").toUpperCase().slice(0, 28),
    department: (item.department || "").toUpperCase().slice(0, 28),
    category: (item.section || item.department || "").toUpperCase().slice(0, 28),
    mrp:      item.mrp || item.rate || 0,
    size:     formatSize(item.size_label || item.size || ""),
    color:    (item.color || "").toUpperCase().slice(0, 12),
  };
}

/* ── React barcode for preview ───────────────────────────────────── */
function BarcodeImage({ value, height = 36, scale = 1 }) {
  const ref = useRef(null);
  const { width } = barcodeSizingFor(value || "", scale);
  // The external JsBarcode script loads async -- whichever label instance
  // happens to mount before it finishes loading used to see
  // `window.JsBarcode` as undefined, bail out of its effect, and never
  // retry (its deps never changed again), leaving that one label's
  // barcode permanently blank while every other label (mounted after the
  // script had already loaded) drew fine. Calling the same ready-flag
  // hook here too means THIS instance re-renders -- and its effect
  // re-runs -- the moment the script actually finishes loading, no
  // matter how early it mounted.
  const jsBarcodeReady = useJsBarcode();
  useEffect(() => {
    if (!ref.current || !window.JsBarcode || !value) return;
    try {
      // displayValue:false -- the human-readable number is rendered as
      // its own plain-text element below (see barcodeTextSizeFor's
      // comment), sized independently instead of being baked into this
      // SVG and stretched along with the bars.
      //
      // Keep a quiet zone within the SVG, even when it is scaled to fit.
      // Fixed SVG height prevents long alphanumeric codes from pushing
      // the barcode text or bars beyond the bottom of the label.
      window.JsBarcode(ref.current, value, {
        format:"CODE128", width, height, margin: 0, marginLeft: width * 16, marginRight: width * 16, displayValue:false,
        lineColor:"#000", background:"#fff",
      });
      // JsBarcode creates a valid numeric viewBox but replaces the SVG's
      // entire inline style. Restore the sizing after rendering; using its
      // width/height attributes (which include "px") as a viewBox is invalid.
      ref.current.removeAttribute("width");
      ref.current.removeAttribute("height");
      Object.assign(ref.current.style, { width: "100%", height: `${height}px`, display: "block" });
    } catch { if (ref.current) ref.current.innerHTML = ""; }
  }, [value, height, width, jsBarcodeReady]);
  return (
    <svg ref={ref} preserveAspectRatio="none" style={{ width:"100%", height, display:"block" }} />
  );
}

/* ── Order-driven row model ──────────────────────────────────────────
 * Shared by the on-screen preview (LabelContent) and the actual print
 * HTML (oneLabelHTML) so they can never render differently from each
 * other. Previously the "Print order" arrows in Label Settings only
 * toggled fields on/off -- the visual layout itself was hardcoded into
 * fixed slots regardless of the order chosen. This walks the saved
 * field order and lays out one row per field, merging two fields into
 * a single row only when they're a known pair (Design No/Aging, MRP/
 * Size) AND sit next to each other in that order -- any other order
 * (e.g. Barcode, MRP, Product Name, Aging, Brand) just stacks one field
 * per line, in the order chosen.
 *
 * Brand/Category deliberately are NOT a pair group (unlike Design No/
 * Aging and MRP/Size): Brand is usually short but Category can be a full
 * phrase (e.g. "Ladies Winter Wear"), and splitting the label's ~134px
 * width 50/50 between them silently truncated Category with no visual
 * cue. Each now always gets its own full-width line instead. */
const PAIR_GROUPS = [
  { kind: "designAging", left: "design_no", right: "aging" },
  { kind: "price",       left: "mrp",       right: "size" },
];
function pairGroupFor(field) {
  return PAIR_GROUPS.find((g) => g.left === field || g.right === field) || null;
}
function soloKindFor(field) {
  if (field === "barcode") return "image";
  if (field === "store_name") return "banner";
  if (field === "product_name") return "hero";
  if (field === "brand" || field === "category") return "bold";
  const group = pairGroupFor(field);
  return group ? group.kind : "extra";
}
function fieldValue(field, v) {
  switch (field) {
    case "product_name": return v.product;
    case "design_no":    return v.designNo;
    case "aging":         return v.aging;
    case "brand":         return v.brand;
    case "category":      return v.category;
    case "mrp":           return v.mrp > 0 ? `Rs.${Number(v.mrp).toLocaleString("en-IN")}/--` : "";
    case "size":          return v.size;
    case "vendor":        return v.vendor;
    case "division":      return v.division;
    case "section":       return v.section;
    case "department":    return v.department;
    case "color":         return v.color;
    default:              return "";
  }
}
function buildLabelRows(templateFields, v, store) {
  const order = normaliseTemplateFields(templateFields);
  const rows = [];
  const used = new Set();
  for (let i = 0; i < order.length; i++) {
    const field = order[i];
    if (used.has(field)) continue;
    used.add(field);

    if (field === "barcode") { rows.push({ kind: "image", bc: v.bc }); continue; }
    if (field === "store_name") { if (store) rows.push({ kind: "banner", value: store }); continue; }

    const group = pairGroupFor(field);
    const nextField = order[i + 1];
    if (group && nextField && !used.has(nextField) && pairGroupFor(nextField) === group) {
      used.add(nextField);
      const leftVal  = fieldValue(group.left, v);
      const rightVal = fieldValue(group.right, v);
      if (!leftVal && !rightVal) continue;
      rows.push({ kind: group.kind, pair: true, leftVal, rightVal });
      continue;
    }

    const value = fieldValue(field, v);
    if (!value) continue;
    rows.push({
      kind: soloKindFor(field), pair: false, value,
      isRightSlot: Boolean(group && group.right === field),
      extraLabel: EXTRA_FIELD_LABELS[field] || null,
    });
  }
  return rows;
}

// A tenant can select more fields in Label Settings than the label's
// original 9-field default fits comfortably -- and whether a specific
// row even APPEARS depends on that specific item having a value for it
// (buildLabelRows skips empty fields). Measuring real rendered DOM per
// item/label used to shrink each one individually, which meant two
// labels sharing the exact same template could print at different text
// sizes just because one item had, say, a Color value and another
// didn't. This worst-case item (every optional field populated) is
// rendered ONCE, off-screen, to measure the template's actual natural
// height -- see ContentFitProbe below -- so the computed shrink is both
// accurate (real DOM measurement, not guessed row heights) AND the same
// for every label in the batch (computed from the template, not from
// each item's own data).
const WORST_CASE_PROBE_ITEM = {
  barcode: "0000000000000000", name: "SAMPLE PRODUCT", sku: "SAMPLE-SKU",
  design_no: "SAMPLE DESIGN NO", brand: "SAMPLE BRAND", vendor_name: "SAMPLE VENDOR",
  division: "SAMPLE DIVISION", section: "SAMPLE SECTION", department: "SAMPLE DEPT",
  mrp: 999, size_label: "XL", color: "SAMPLE COLOUR", grn_date: "2026-01-01",
};

// Renders the worst-case label content off-screen (not display:none --
// that would report a zero height) at the paper's baseline scale, and
// reports its real natural height to the parent. Runs on every render
// (no dependency array) so it naturally re-measures once the probe's own
// barcode has actually drawn (JsBarcode draws asynchronously), but
// `onMeasured` only triggers a state update in the parent when the
// value genuinely changes, so this converges after 1-2 renders instead
// of looping.
function ContentFitProbe({ templateFields, lw, baselineScale, onMeasured, item, storeName }) {
  const ref = useRef(null);
  const v = labelFields(item || WORST_CASE_PROBE_ITEM);
  const rows = buildLabelRows(templateFields, v, storeName ? storeName.toUpperCase() : "");
  useLayoutEffect(() => {
    if (ref.current) onMeasured(ref.current.scrollHeight);
  });
  return (
    <div style={{ position: "fixed", top: -9999, left: -9999, visibility: "hidden", pointerEvents: "none", width: lw }}>
      <div ref={ref} style={{
        display: "flex", flexDirection: "column",
        padding: `${(3 * baselineScale).toFixed(1)}px ${(5 * baselineScale).toFixed(1)}px`,
        boxSizing: "border-box", fontFamily: "Arial, sans-serif",
      }}>
        <LabelRowsReact rows={rows} scale={baselineScale} />
      </div>
    </div>
  );
}

/* ── Single label — BOLD CLEAR layout ───────────────────────────── */
function LabelRowsReact({ rows, scale = 1 }) {
  const px = (n) => +(n * scale).toFixed(2);
  return rows.map((row, idx) => {
    switch (row.kind) {
      case "banner":
        return <div key={idx} style={{ fontSize: px(7), fontWeight: 900, textAlign: "center", textTransform: "uppercase", letterSpacing: "0.05em", borderBottom: "0.8px solid #000", paddingBottom: 1, marginBottom: px(2), flexShrink: 0 }}>{row.value}</div>;
      case "image": {
        const bcHeight = Math.round(36 * scale);
        return (
          <React.Fragment key={idx}>
            <div style={{ flexShrink: 0 }}>
              {row.bc
                ? <><BarcodeImage value={row.bc} height={bcHeight} scale={scale} /><div style={{ display: "block", width: "100%", fontSize: barcodeTextSizeFor(row.bc, scale), fontWeight: 700, fontFamily: "Arial, sans-serif", color: "#000", textAlign: "center", overflowWrap: "anywhere", marginTop: 2, lineHeight: 1.1 }}>{row.bc}</div></>
                : <div style={{ height: bcHeight, border: "1px dashed #ccc", display: "flex", alignItems: "center", justifyContent: "center", fontSize: px(7), color: "#aaa" }}>No barcode</div>}
            </div>
            <div style={{ height: "0.8px", background: "#000", margin: `${px(2)}px 0`, flexShrink: 0 }} />
          </React.Fragment>
        );
      }
      case "hero":
        return <div key={idx} style={{ fontSize: px(11), fontWeight: 900, color: "#000", lineHeight: 1.15, letterSpacing: "0.02em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 0, marginBottom: 1 }}>{row.value || "-"}</div>;
      case "bold":
        return <div key={idx} style={{ fontSize: px(8.5), fontWeight: 700, color: "#000", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 0, marginBottom: 1 }}>{row.value}</div>;
      case "designAging":
        return (
          <div key={idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexShrink: 0, marginBottom: 1, overflow: "hidden" }}>
            <span style={{ fontSize: px(8.5), fontWeight: 700, color: "#000", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
              {row.pair ? (row.leftVal || "-") : (row.isRightSlot ? "" : row.value)}
            </span>
            {(row.pair ? row.rightVal : (row.isRightSlot ? row.value : "")) && (
              <span style={{ fontSize: px(8.5), fontWeight: 700, color: "#000", flexShrink: 1, minWidth: 0, maxWidth: "55%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginLeft: px(4) }}>
                {row.pair ? row.rightVal : row.value}
              </span>
            )}
          </div>
        );
      case "price":
        return (
          <div key={idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexShrink: 0 }}>
            <span style={{ fontSize: px(13), fontWeight: 900, color: "#000", letterSpacing: "-0.02em" }}>
              {row.pair ? row.leftVal : (!row.isRightSlot ? row.value : "")}
            </span>
            <span style={{ fontSize: px(14), fontWeight: 900, color: "#000" }}>
              {row.pair ? row.rightVal : (row.isRightSlot ? row.value : "")}
            </span>
          </div>
        );
      case "extra":
        return <div key={idx} style={{ fontSize: px(7.2), lineHeight: 1.15, fontWeight: 700, color: "#111", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginBottom: 2 }}>{row.extraLabel}: {row.value}</div>;
      default:
        return null;
    }
  });
}

function LabelContent({ item, storeName, templateFields, lw, lh, scale }) {
  const v = labelFields(item);
  const store = storeName ? storeName.toUpperCase() : "";
  const rows = buildLabelRows(templateFields, v, store);
  const padV = 3 * scale, padH = 5 * scale;

  // `scale` already has any content-fit shrink baked in (see
  // estimateContentFitScale) -- computed ONCE up front from which fields
  // the template selects, not measured per rendered instance. An
  // earlier version measured each label's actual rendered height and
  // shrank it individually, which meant two labels using the exact same
  // template could come out at visibly different text sizes just
  // because one item happened to have, say, a Color value and another
  // didn't (fewer/more rows => different measured height => different
  // shrink). Computing the fit once from the template keeps every label
  // in a batch the same size, consistently.
  return (
    <div style={{
      width: lw, height: lh,
      display: "flex", flexDirection: "column", justifyContent: "center",
      padding: `${padV.toFixed(1)}px ${padH.toFixed(1)}px`,
      boxSizing: "border-box",
      background: "#fff",
      fontFamily: "Arial, sans-serif",
      overflow: "hidden",
    }}>
      <LabelRowsReact rows={rows} scale={scale} />
    </div>
  );
}

/* ── Build print HTML ────────────────────────────────────────────── */
function renderRowHTML(row, scale) {
  const px = (n) => +(n * scale).toFixed(2);
  switch (row.kind) {
    case "banner":
      return `<div style="font-size:${px(7)}px;font-weight:900;text-align:center;text-transform:uppercase;letter-spacing:0.05em;border-bottom:0.8px solid #000;padding-bottom:1px;margin-bottom:${px(2)}px;flex-shrink:0;">${row.value}</div>`;
    case "hero":
      return `<div style="font-size:${px(11)}px;font-weight:900;color:#000;line-height:1.15;letter-spacing:0.02em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:0;margin-bottom:1px;">${row.value || "—"}</div>`;
    case "bold":
      return `<div style="font-size:${px(8.5)}px;font-weight:700;color:#000;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:0;margin-bottom:1px;">${row.value}</div>`;
    case "designAging": {
      const left  = row.pair ? (row.leftVal || "—") : (row.isRightSlot ? "" : row.value);
      const right = row.pair ? row.rightVal : (row.isRightSlot ? row.value : "");
      return `<div style="display:flex;justify-content:space-between;align-items:baseline;flex-shrink:0;margin-bottom:1px;overflow:hidden;">
        <span style="font-size:${px(8.5)}px;font-weight:700;color:#000;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${left}</span>
        ${right ? `<span style="font-size:${px(8.5)}px;font-weight:700;color:#000;flex-shrink:1;min-width:0;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-left:${px(4)}px;">${right}</span>` : ""}
      </div>`;
    }
    case "price": {
      const left  = row.pair ? row.leftVal : (!row.isRightSlot ? row.value : "");
      const right = row.pair ? row.rightVal : (row.isRightSlot ? row.value : "");
      return `<div style="display:flex;justify-content:space-between;align-items:baseline;flex-shrink:0;">
        <span style="font-size:${px(13)}px;font-weight:900;color:#000;letter-spacing:-0.02em;">${left || ""}</span>
        <span style="font-size:${px(14)}px;font-weight:900;color:#000;">${right || ""}</span>
      </div>`;
    }
    case "extra":
      return `<div style="font-size:${px(7.2)}px;line-height:1.15;font-weight:700;color:#111;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:2px;">${row.extraLabel}: ${row.value}</div>`;
    default:
      return "";
  }
}
function renderImageRowHTML(row, svgId, scale = 1) {
  const bcHeight = Math.round(36 * scale);
  const textSize = barcodeTextSizeFor(row.bc || "", scale);
  const barcodeText = String(row.bc || "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const barcodeEl = row.bc
    ? `<svg id="${svgId}" preserveAspectRatio="none" style="width:100%;height:${bcHeight}px;display:block;"></svg><div style="font-size:${textSize}px;font-weight:700;font-family:Arial,sans-serif;color:#000;text-align:center;overflow-wrap:anywhere;margin-top:2px;line-height:1.1;">${barcodeText}</div>`
    : `<div style="height:${bcHeight}px;border:1px dashed #ccc;display:flex;align-items:center;justify-content:center;font-size:${(7*scale).toFixed(1)}px;color:#aaa;">No barcode</div>`;
  return `<div style="flex-shrink:0;">${barcodeEl}</div><div style="height:0.8px;background:#000;margin:${(2*scale).toFixed(1)}px 0;flex-shrink:0;"></div>`;
}

function buildPrintHTML(printItems, storeName, jsUrl, templateFields, paper) {
  const { lw, lh, gap, rollW, perRow, scale } = paper;
  function oneLabelHTML(item, svgId) {
    const v = labelFields(item);
    const store = storeName ? storeName.toUpperCase() : "";
    const rows = buildLabelRows(templateFields, v, store);
    const bodyHTML = rows.map((row) => row.kind === "image" ? renderImageRowHTML(row, svgId, scale) : renderRowHTML(row, scale)).join("\n");
    // `scale` already has the content-fit shrink baked in (see
    // estimateContentFitScale) -- computed once from the template, not
    // measured per label, so every label in the batch prints at the same
    // size instead of varying by which optional fields happen to be
    // populated on any one item.
    return `<div style="width:${lw}px;height:${lh}px;display:flex;flex-direction:column;justify-content:center;padding:${(3*scale).toFixed(1)}px ${(5*scale).toFixed(1)}px;box-sizing:border-box;background:#fff;font-family:Arial,sans-serif;overflow:hidden;">${bodyHTML}</div>`;
  }

  // Group items into physical rows on the roll -- 2 side by side if the
  // chosen paper is a 2-up roll, otherwise 1 per row.
  const perPage = perRow === 2 ? 2 : 1;
  const rows = [];
  for (let i = 0; i < printItems.length; i += perPage) {
    rows.push(printItems.slice(i, i + perPage));
  }

  const svgMap = [];
  let svgIdx = 0;

  const rowsHTML = rows.map((group, rowIdx) => {
    const ids = group.map(() => `bc_${svgIdx++}`);
    group.forEach((it, i) => svgMap.push({ id: ids[i], bc: it.barcode || "" }));

    // page-break ONLY between rows, NOT after last row — each page is
    // exactly one physical label-row. Requires the printer's gap sensor
    // to be calibrated to the actual roll; see header note.
    const isLast = rowIdx === rows.length - 1;
    const pb = isLast ? "" : "page-break-after:always;break-after:page;";

    const cells = group.map((it, i) => oneLabelHTML(it, ids[i])).join(
      perPage === 2 ? `<div style="width:${gap}px;flex-shrink:0;background:#fff;"></div>` : ""
    );
    const filler = (perPage === 2 && group.length < 2) ? `<div style="width:${gap}px;flex-shrink:0;background:#fff;"></div><div style="width:${lw}px;height:${lh}px;background:#fff;"></div>` : "";

    return `<div style="display:flex;flex-direction:row;width:${rollW}px;height:${lh}px;margin:0;padding:0;background:#fff;${pb}">
      ${cells}${filler}
    </div>`;
  }).join("\n");

  const barcodeInits = svgMap.map(({ id, bc }) => {
    if (!bc) return "";
    const { width } = barcodeSizingFor(bc, scale);
    const bcHeight = Math.round(36 * scale);
    const bcMargin = width * 16;
    // displayValue:false -- the number is its own plain-text element
    // (written directly into the HTML by renderImageRowHTML), not baked
    // into this SVG, so it isn't subject to the viewBox stretch below.
    // Use the same quiet zones and fixed height as the preview.
    return `try{var e=document.getElementById("${id}");if(e){JsBarcode(e,${JSON.stringify(bc).replace(/</g, "\\u003c")},{format:"CODE128",width:${width},height:${bcHeight},margin:0,marginLeft:${bcMargin},marginRight:${bcMargin},displayValue:false,lineColor:"#000",background:"#fff"});e.removeAttribute("width");e.removeAttribute("height");e.style.width="100%";e.style.height="${bcHeight}px";e.style.display="block";}}catch(ex){}`;
  }).join("\n");

  const rollWmm = Math.round(rollW / 96 * 25.4);
  const rollHmm = Math.round(lh / 96 * 25.4);
  const totalH  = rows.length * lh;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Print Labels</title>
<style>
  * { box-sizing:border-box; margin:0; padding:0; }
  @page { size:${rollWmm}mm ${rollHmm}mm; margin:0; }
  html, body {
    margin:0 !important; padding:0 !important;
    background:#fff;
    width:${rollW}px;
    height:${totalH}px;
    max-height:${totalH}px;
    overflow:hidden;
  }
</style>
</head>
<body>
${rowsHTML}
<script src="${jsUrl}"><\/script>
<script>
window.onload = function() {
  ${barcodeInits}
  setTimeout(function(){ window.print(); }, 800);
};
<\/script>
</body>
</html>`;
}

/* ── Main component ───────────────────────────────────────────────── */
export default function BarcodeStickerPrint({ items = [], onClose, storeName = "", templateFields = DEFAULT_TEMPLATE_FIELDS }) {
  useJsBarcode();
  const [copies,  setCopies]  = useState(1);
  const [stName,  setStName]  = useState(storeName);
  const [showAll, setShowAll] = useState(false);
  const [visible, setVisible] = useState(false);
  const [paperW,    setPaperW]    = useState(() => loadSavedPaper().w);
  const [paperH,    setPaperH]    = useState(() => loadSavedPaper().h);
  const [perRow,    setPerRow]    = useState(() => loadSavedPaper().perRow);
  const [presetKey, setPresetKey] = useState(() => {
    const saved = loadSavedPaper();
    const match = PAPER_PRESETS.find(p => p.key !== "custom" && p.w === saved.w && p.h === saved.h && p.perRow === saved.perRow);
    return match ? match.key : "custom";
  });

  useEffect(() => {
    const t   = setTimeout(() => setVisible(true), 10);
    const esc = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    return () => { clearTimeout(t); window.removeEventListener("keydown", esc); document.body.style.overflow = ""; };
  }, [onClose]);

  // Persist the chosen paper size per-browser -- it describes the roll
  // physically loaded in THIS till's printer, not a tenant-wide content
  // preference like the field order (that one's already saved server-side).
  useEffect(() => {
    localStorage.setItem(PAPER_STORAGE_KEY, JSON.stringify({ w: paperW, h: paperH, perRow }));
  }, [paperW, paperH, perRow]);

  const safePaperW = Math.max(10, Math.min(120, Number(paperW) || 38));
  const safePaperH = Math.max(10, Math.min(120, Number(paperH) || 38));
  const lw   = mmToPx(safePaperW);
  const lh   = mmToPx(safePaperH);
  const gap  = mmToPx(GAP_MM);
  const rollW = perRow === 2 ? lw * 2 + gap : lw;
  // Scale every fixed font-size/padding/barcode dimension (all tuned for
  // the original 38x38mm label) relative to the smaller side of whatever
  // size is chosen now, so a bigger label gets bigger text/barcode instead
  // of the same fixed-size content floating in extra empty space, and a
  // smaller label shrinks instead of clipping.
  const paperScale = Math.max(0.45, Math.min(2.2, Math.min(lw, lh) / 144));
  const [contentFit, setContentFit] = useState(1);
  const handleProbeMeasured = useCallback((natural) => {
    const padV = 3 * paperScale;
    const availH = lh - padV * 2;
    const fit = natural > availH && natural > 0 ? Math.max(0.55, availH / natural) : 1;
    setContentFit((prev) => (Math.abs(prev - fit) > 0.001 ? fit : prev));
  }, [lh, paperScale]);
  const scale = paperScale * contentFit;
  const paper = { lw, lh, gap, rollW, perRow, scale };

  const applyPreset = (key) => {
    setPresetKey(key);
    if (key === "custom") return;
    const p = PAPER_PRESETS.find(pp => pp.key === key);
    if (p) { setPaperW(p.w); setPaperH(p.h); setPerRow(p.perRow); }
  };

  const safeCopies = Math.max(1, Math.min(50, Number.parseInt(copies, 10) || 1));
  const printItems = [];
  for (const item of items) {
    for (let i = 0; i < safeCopies; i++) printItems.push(item);
  }

  const perPagePreview = perRow === 2 ? 2 : 1;
  const totalRows = Math.ceil(printItems.length / perPagePreview);
  const preview   = showAll ? printItems : printItems.slice(0, 8);

  // Code 128 can use up to 11 modules per character, plus start,
  // checksum, stop and the two 16-module quiet zones. Use this upper
  // bound so an alphanumeric variant code isn't assumed to be as compact
  // as an all-numeric code. At 203 dpi a module below 0.25 mm is less
  // than two printer dots and can become unreadable on thermal labels.
  const longestBarcodeValue = items.reduce((longest, item) => String(item.barcode || "").length > longest.length ? String(item.barcode) : longest, "");
  const probeItem = items.reduce((largest, item) => {
    const score = (entry) => buildLabelRows(templateFields, labelFields(entry), stName).length * 1000 + String(entry.barcode || "").length;
    return !largest || score(item) > score(largest) ? item : largest;
  }, null);
  const longestBarcode = longestBarcodeValue.length;
  const requiredModules = 11 * (longestBarcode + 2) + 13 + 32;
  const usableWidthMm = (lw - 10 * scale) / 96 * 25.4;
  const recommendedWidthMm = Math.ceil(requiredModules * 0.25 + 10 * scale / 96 * 25.4);
  const barcodeTooDense = longestBarcode > 0 && usableWidthMm / requiredModules < 0.25;

  const handlePrint = useCallback(() => {
    const jsUrl = "https://cdnjs.cloudflare.com/ajax/libs/jsbarcode/3.11.6/JsBarcode.all.min.js";
    const html  = buildPrintHTML(printItems, stName, jsUrl, templateFields, paper);
    const win   = window.open("", "_blank", "width=500,height=400");
    if (!win) { alert("Pop-up blocked — allow pop-ups for this site."); return; }
    win.document.open();
    win.document.write(html);
    win.document.close();
  }, [printItems, stName, templateFields, lw, lh, gap, rollW, perRow, scale]);

  // ── Direct USB printing ──────────────────────────────────────────────
  // Bypasses the browser print dialog entirely -- see src/lib/eplLabelPrint.js
  // for why: on Raphaaa's 5 tills, each machine's own print-driver settings
  // (margins/scale/paper size) could silently distort the barcode's bar
  // widths, which is what made some printed labels unscannable even though
  // they looked fine on screen. Sending raw EPL bytes straight to the
  // printer over WebUSB means every till prints pixel-identical output
  // regardless of that machine's driver config.
  const [usbDevice, setUsbDevice] = useState(null);
  const [usbStatus, setUsbStatus] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const remembered = await getRememberedPrinters().catch(() => []);
      if (!cancelled && remembered.length > 0) {
        try {
          const device = await openRememberedPrinter(remembered[0]);
          if (!cancelled) { setUsbDevice(device); setUsbStatus(`Connected: ${device.productName || "USB printer"}`); }
        } catch {
          // Previously granted but not opening right now (unplugged, in use
          // elsewhere) -- fall through silently, "Connect Printer" button
          // still lets the user retry.
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleConnectPrinter = useCallback(async () => {
    setUsbStatus("Connecting…");
    try {
      const device = await requestPrinterDevice();
      setUsbDevice(device);
      setUsbStatus(`Connected: ${device.productName || "USB printer"}`);
    } catch (err) {
      setUsbStatus(err?.message || "Could not connect to printer.");
    }
  }, []);

  const buildEplForBatch = useCallback(() => buildEplJob(
    printItems,
    (item) => buildLabelRows(templateFields, labelFields(item), stName ? stName.toUpperCase() : ""),
    { labelWidthMm: safePaperW, labelHeightMm: safePaperH, gapMm: GAP_MM, perRow },
  ), [printItems, templateFields, stName, safePaperW, safePaperH, perRow]);

  const handleUsbPrint = useCallback(async () => {
    if (!usbDevice) { setUsbStatus("Connect a printer first."); return; }
    setUsbStatus("Printing…");
    try {
      await sendEplToDevice(usbDevice, buildEplForBatch());
      setUsbStatus(`Sent ${printItems.length} label${printItems.length !== 1 ? "s" : ""} to printer.`);
    } catch (err) {
      setUsbStatus(err?.message || "USB print failed.");
    }
  }, [usbDevice, printItems, buildEplForBatch]);

  // ── Local print-agent (Option B) ─────────────────────────────────────
  // For tills where WebUSB can't open the printer directly (Windows'
  // existing driver already claims the USB interface -- confirmed live on
  // this fleet's GT800s as "Access denied"). label_print_agent/print_agent.py
  // runs on the till and forwards the same EPL bytes to Windows' own print
  // queue as a RAW job instead.
  const AGENT_PRINTER_KEY = "rms_label_agent_printer_v1";
  const [agentPrinterName, setAgentPrinterName] = useState(() => localStorage.getItem(AGENT_PRINTER_KEY) || "");
  const [agentPrinters, setAgentPrinters] = useState([]);
  const [agentStatus, setAgentStatus] = useState("");

  useEffect(() => {
    localStorage.setItem(AGENT_PRINTER_KEY, agentPrinterName);
  }, [agentPrinterName]);

  const handleListAgentPrinters = useCallback(async () => {
    setAgentStatus("Looking for the local print agent…");
    try {
      const printers = await getAgentPrinters();
      setAgentPrinters(printers);
      setAgentStatus(printers.length ? "Pick this till's printer below." : "Agent is running but reports no printers installed.");
    } catch (err) {
      setAgentStatus(err?.message || "Could not reach the local print agent.");
    }
  }, []);

  const handleAgentPrint = useCallback(async () => {
    if (!agentPrinterName.trim()) { setAgentStatus("Enter this till's exact Windows printer name first."); return; }
    setAgentStatus("Printing…");
    try {
      await sendEplToLocalAgent(buildEplForBatch(), agentPrinterName.trim());
      setAgentStatus(`Sent ${printItems.length} label${printItems.length !== 1 ? "s" : ""} to printer.`);
    } catch (err) {
      setAgentStatus(err?.message || "Local agent print failed.");
    }
  }, [agentPrinterName, printItems, buildEplForBatch]);

  return ReactDOM.createPortal(
    <>
      <ContentFitProbe templateFields={templateFields} lw={lw} baselineScale={paperScale} onMeasured={handleProbeMeasured} item={probeItem} storeName={stName} />
      <div onClick={onClose} style={{ position:"fixed", inset:0, zIndex:99998, background:"rgba(10,14,22,0.7)", backdropFilter:"blur(6px)", transition:"opacity .2s", opacity:visible?1:0 }} />
      <div onClick={e=>e.stopPropagation()} style={{
        position:"fixed", top:"50%", left:"50%",
        transform:visible?"translate(-50%,-50%) scale(1)":"translate(-50%,-48%) scale(0.96)",
        zIndex:99999, width:"calc(100vw - 32px)", maxWidth:860, maxHeight:"92vh",
        display:"flex", flexDirection:"column", borderRadius:18, background:"#fff",
        border:"1px solid #E4EAF3", boxShadow:"0 32px 80px rgba(10,14,22,0.3)",
        overflow:"hidden", transition:"transform .28s cubic-bezier(.16,1,.3,1), opacity .22s",
        opacity:visible?1:0,
      }}>

        {/* Header */}
        <div style={{ flexShrink:0, padding:"16px 22px 12px", background:"linear-gradient(135deg,#0F1B2D,#1A2D47)", display:"flex", alignItems:"center", gap:14 }}>
          <div style={{ width:38, height:38, borderRadius:10, background:"#F59E0B22", border:"1px solid #F59E0B44", display:"flex", alignItems:"center", justifyContent:"center", fontSize:18 }}>🏷️</div>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:15, fontWeight:800, color:"#fff" }}>Print Labels</div>
            <div style={{ fontSize:11, color:"#94A3B8", marginTop:1 }}>
              {items.length} item{items.length!==1?"s":""} · {printItems.length} label{printItems.length!==1?"s":""} · {totalRows} row{totalRows!==1?"s":""} on roll
            </div>
          </div>
          <button onClick={onClose} style={{ width:30, height:30, borderRadius:8, border:"1px solid #334155", background:"transparent", color:"#94A3B8", cursor:"pointer", fontSize:14, display:"flex", alignItems:"center", justifyContent:"center" }}>✕</button>
        </div>

        {/* Controls */}
        <div style={{ flexShrink:0, padding:"14px 22px", borderBottom:"1px solid #F1F5F9", background:"#F8FAFD", display:"flex", flexWrap:"wrap", gap:14, alignItems:"flex-end" }}>
          <div>
            <label style={{ display:"block", fontSize:9, fontWeight:700, color:"#64748B", textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:4 }}>Copies per Item</label>
            <div style={{ display:"flex", alignItems:"center", gap:8 }}>
              <button onClick={() => setCopies(c=>Math.max(1, safeCopies-1))} style={{ width:32, height:32, borderRadius:8, border:"1.5px solid #E4EAF3", background:"#fff", cursor:"pointer", fontSize:20, fontWeight:700, color:"#475569", display:"flex", alignItems:"center", justifyContent:"center" }}>−</button>
              <input aria-label="Copies per item" type="number" min="1" max="50" value={copies} onChange={e=>setCopies(e.target.value)} onBlur={()=>setCopies(safeCopies)} style={{ width:48, height:32, borderRadius:8, border:"1.5px solid #E4EAF3", background:"#fff", color:"#0F1B2D", fontSize:15, fontWeight:800, textAlign:"center", outline:"none" }} />
              <button onClick={() => setCopies(c=>Math.min(50, safeCopies+1))} style={{ width:32, height:32, borderRadius:8, border:"1.5px solid #E4EAF3", background:"#fff", cursor:"pointer", fontSize:20, fontWeight:700, color:"#475569", display:"flex", alignItems:"center", justifyContent:"center" }}>＋</button>
            </div>
          </div>

          <div style={{ minWidth:190 }}>
            <label style={{ display:"block", fontSize:9, fontWeight:700, color:"#64748B", textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:4 }}>Paper / Label Size</label>
            <select value={presetKey} onChange={e=>applyPreset(e.target.value)}
              style={{ width:"100%", padding:"7px 10px", borderRadius:8, border:"1.5px solid #E4EAF3", fontSize:12.5, fontWeight:600, color:"#0F1B2D", outline:"none", background:"#fff" }}>
              {PAPER_PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </div>

          {presetKey === "custom" && (
            <div style={{ display:"flex", alignItems:"flex-end", gap:8 }}>
              <div>
                <label style={{ display:"block", fontSize:9, fontWeight:700, color:"#64748B", textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:4 }}>Width (mm)</label>
                <input type="number" min="10" max="120" value={paperW} onChange={e=>setPaperW(e.target.value)}
                  style={{ width:60, padding:"7px 8px", borderRadius:8, border:"1.5px solid #E4EAF3", fontSize:13, fontWeight:700, textAlign:"center", outline:"none" }} />
              </div>
              <div>
                <label style={{ display:"block", fontSize:9, fontWeight:700, color:"#64748B", textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:4 }}>Height (mm)</label>
                <input type="number" min="10" max="120" value={paperH} onChange={e=>setPaperH(e.target.value)}
                  style={{ width:60, padding:"7px 8px", borderRadius:8, border:"1.5px solid #E4EAF3", fontSize:13, fontWeight:700, textAlign:"center", outline:"none" }} />
              </div>
              <div>
                <label style={{ display:"block", fontSize:9, fontWeight:700, color:"#64748B", textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:4 }}>Per row</label>
                <select value={perRow} onChange={e=>setPerRow(Number(e.target.value))}
                  style={{ padding:"7px 8px", borderRadius:8, border:"1.5px solid #E4EAF3", fontSize:12.5, fontWeight:600, outline:"none", background:"#fff" }}>
                  <option value={1}>1-up</option>
                  <option value={2}>2-up</option>
                </select>
              </div>
            </div>
          )}

          <div style={{ flex:1, minWidth:140 }}>
            <label style={{ display:"block", fontSize:9, fontWeight:700, color:"#64748B", textTransform:"uppercase", letterSpacing:"0.07em", marginBottom:4 }}>Store Name (optional)</label>
            <input value={stName} onChange={e=>setStName(e.target.value)} placeholder="e.g. New Market Store"
              style={{ width:"100%", padding:"7px 12px", borderRadius:8, border:"1.5px solid #E4EAF3", fontSize:13, outline:"none", boxSizing:"border-box" }} />
          </div>

          <div style={{ display:"flex", gap:8, flexShrink:0 }}>
            {usbDevice ? (
              <button onClick={handleUsbPrint} style={{
                padding:"10px 22px", borderRadius:10, border:"none",
                background:"linear-gradient(135deg,#059669,#047857)",
                color:"#fff", fontWeight:800, fontSize:14, cursor:"pointer",
                boxShadow:"0 4px 14px rgba(5,150,105,0.4)",
                display:"flex", alignItems:"center", gap:8,
              }}>
                🔌 USB Print
              </button>
            ) : (
              <button onClick={handleConnectPrinter} style={{
                padding:"10px 16px", borderRadius:10, border:"1.5px solid #059669",
                background:"#fff", color:"#047857", fontWeight:700, fontSize:12.5, cursor:"pointer",
                display:"flex", alignItems:"center", gap:6,
              }}>
                🔌 Connect Printer (USB)
              </button>
            )}
            <button onClick={handlePrint} style={{
              padding:"10px 28px", borderRadius:10, border:"none",
              background:"linear-gradient(135deg,#D97706,#B45309)",
              color:"#fff", fontWeight:800, fontSize:14, cursor:"pointer",
              boxShadow:"0 4px 14px rgba(217,119,6,0.4)",
              display:"flex", alignItems:"center", gap:8,
            }}>
              🖨️ Print
            </button>
          </div>
        </div>

        {/* Local print-agent (Option B — works when WebUSB "Access denied" on this till) */}
        <div style={{ flexShrink:0, padding:"10px 22px", borderBottom:"1px solid #F1F5F9", background:"#F8FAFD", display:"flex", flexWrap:"wrap", gap:10, alignItems:"center" }}>
          <span style={{ fontSize:9, fontWeight:700, color:"#64748B", textTransform:"uppercase", letterSpacing:"0.07em" }}>Or via Local Agent</span>
          <input
            list="rms-agent-printers"
            value={agentPrinterName}
            onChange={e => setAgentPrinterName(e.target.value)}
            placeholder="Exact Windows printer name on this till"
            style={{ flex:1, minWidth:200, padding:"7px 12px", borderRadius:8, border:"1.5px solid #E4EAF3", fontSize:12.5, outline:"none", boxSizing:"border-box" }}
          />
          <datalist id="rms-agent-printers">
            {agentPrinters.map(p => <option key={p} value={p} />)}
          </datalist>
          <button onClick={handleListAgentPrinters} style={{
            padding:"7px 12px", borderRadius:8, border:"1.5px solid #6366F1",
            background:"#fff", color:"#4F46E5", fontWeight:700, fontSize:11.5, cursor:"pointer",
          }}>
            Find Printers
          </button>
          <button onClick={handleAgentPrint} style={{
            padding:"8px 18px", borderRadius:8, border:"none",
            background:"linear-gradient(135deg,#4F46E5,#4338CA)",
            color:"#fff", fontWeight:800, fontSize:12.5, cursor:"pointer",
          }}>
            Agent Print
          </button>
          {agentStatus && <span style={{ fontSize:11, color:"#64748B", fontWeight:600 }}>{agentStatus}</span>}
        </div>

        {/* Tip */}
        <div style={{ flexShrink:0, padding:"8px 22px", background:"#FFFBEB", borderBottom:"1px solid #FDE68A", fontSize:11, color:"#92400E", fontWeight:600 }}>
          💡 Print dialog → Printer: <strong>ZDesigner GT800 (EPL)</strong> · Paper: <strong>{Math.round(rollW/96*25.4)}×{safePaperH}mm</strong> · Margins: <strong>None</strong> · Scale: <strong>100%</strong>
          {usbStatus && <> · <strong>USB:</strong> {usbStatus}</>}
        </div>
        {barcodeTooDense && (
          <div role="alert" style={{ flexShrink:0, padding:"10px 22px", background:"#FEF2F2", color:"#991B1B", fontSize:12, fontWeight:700 }}>
            This barcode may be too dense for a 203 dpi label printer. Use a label at least {recommendedWidthMm} mm wide, then print at 100% and scan a test label. The barcode value stays the same.
          </div>
        )}

        {/* Preview */}
        <div style={{ flex:1, overflowY:"auto", minHeight:0, padding:"16px 22px", background:"#F1F5F9" }}>
          <div style={{ marginBottom:10, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
            <span style={{ fontSize:11, fontWeight:700, color:"#64748B" }}>
              Preview — {preview.length} of {printItems.length} label{printItems.length!==1?"s":""}
            </span>
            {printItems.length > preview.length && (
              <button onClick={() => setShowAll(v=>!v)} style={{ fontSize:11, fontWeight:700, color:"#6366F1", background:"none", border:"none", cursor:"pointer" }}>
                {showAll?"Show less":`Show all ${printItems.length}`}
              </button>
            )}
          </div>

          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            {Array.from({ length: Math.ceil(preview.length / perPagePreview) }).map((_, rowIdx) => (
              <div key={rowIdx} style={{ display:"flex", gap, background:"#e5e7eb", padding:8, borderRadius:10, border:"1px solid #d1d5db", width:"fit-content" }}>
                {Array.from({ length: perPagePreview }).map((_, col) => {
                  const item = preview[rowIdx * perPagePreview + col];
                  return item
                    ? <div key={col} style={{ border:"1px solid #9ca3af", borderRadius:3, overflow:"hidden", background:"#fff" }}>
                        <LabelContent item={item} storeName={stName} templateFields={templateFields} lw={lw} lh={lh} scale={scale} />
                      </div>
                    : <div key={col} style={{ width:lw, height:lh, background:"#f3f4f6", border:"1px dashed #d1d5db", borderRadius:3, display:"flex", alignItems:"center", justifyContent:"center" }}>
                        <span style={{ fontSize:10, color:"#9ca3af" }}>blank</span>
                      </div>;
                })}
              </div>
            ))}
          </div>

          <div style={{ marginTop:12, fontSize:10, color:"#94A3B8", textAlign:"center" }}>
            {perRow === 2
              ? "2 labels per row on roll. Odd copies = right column blank on last row."
              : "1 label per row on roll."}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}








