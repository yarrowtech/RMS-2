import { API_BASE_URL as APP_API_URL } from "../../config/api.js";

// import React, { useEffect, useState, useCallback } from "react";
// import {
//   FaFilter, FaSearch, FaBoxes, FaLayerGroup, FaBuilding,
//   FaSyncAlt, FaChevronDown, FaWarehouse, FaTimes, FaTag,
//   FaStore, FaUserTie, FaTrashAlt, FaClipboardList, FaEdit,
//   FaPrint, FaExclamationTriangle, FaPlus,
// } from "react-icons/fa";
// import QuickFillPanel from "../Quickfillpanel";
// import BarcodeStickerPrint from "../BarcodeStickerPrint";
// import ReactDOM from "react-dom";
// import InventoryProductForm from "./InventoryProductForm";
// import SplitProductModal from "./SplitProductModal";

// const API = APP_API_URL;

// // ── Shared auth token lookup — keeps the same fallback order used
// // elsewhere in this app (admin_token → access_token → token) so this
// // component matches how the rest of the authenticated pages resolve it.
// function getAdminToken() {
//   return (
//     localStorage.getItem("admin_token")  ||
//     localStorage.getItem("access_token") ||
//     localStorage.getItem("token")        ||
//     ""
//   );
// }

// // ── Colour helpers ────────────────────────────────────────────────────────────
// const colourLabel = (raw = "") => {
//   if (!raw) return null;
//   const cleaned = raw.replace(/^#/, "").trim();
//   return /^[0-9A-Fa-f]{3,6}$/.test(cleaned) ? `#${cleaned}` : cleaned;
// };
// const swatchBg = (raw = "") => {
//   const cleaned = raw.replace(/^#/, "").trim();
//   return /^[0-9A-Fa-f]{3,6}$/.test(cleaned) ? `#${cleaned}` : raw;
// };

// function parseVariantLabel(productLabel = "") {
//   const parts = productLabel.split(" | ");
//   const base  = parts[0] || productLabel;
//   const size  = parts.length === 3 ? parts[1] : null;
//   const color = parts.length >= 2 ? parts[parts.length - 1] : null;
//   const isColour = color && (/^#?[0-9A-Fa-f]{3,6}$/.test(color) || /^[A-Za-z\s]+$/.test(color));
//   return { base, size, color: isColour ? color : null };
// }

// function VariantBadge({ size, color }) {
//   if (!size && !color) return null;
//   const label = colourLabel(color);
//   const bg    = color ? swatchBg(color) : null;
//   return (
//     <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 whitespace-nowrap">
//       {size && <span className="font-semibold text-indigo-700">{size}</span>}
//       {size && color && <span className="text-slate-300">|</span>}
//       {color && (
//         <>
//           <span className="inline-block w-3 h-3 rounded-sm border border-slate-300 shrink-0" style={{ background: bg }} />
//           <span>{label}</span>
//         </>
//       )}
//     </span>
//   );
// }

// function SourceBadge({ source, vendorName, grnNo }) {
//   if (source === "grn") return (
//     <span style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:700, background:"#FFFBEB", color:"#D97706", border:"1px solid #FDE68A", maxWidth:160, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} title={grnNo || "GRN Inward"}>
//       <FaClipboardList style={{ fontSize:9, flexShrink:0 }} />
//       {grnNo ? `GRN · ${grnNo.split("/")[1] || grnNo}` : "GRN Inward"}
//     </span>
//   );
//   if (source === "vendor") return (
//     <span style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:700, background:"#ECFDF5", color:"#059669", border:"1px solid #A7F3D0", maxWidth:160, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} title={vendorName}>
//       <FaUserTie style={{ fontSize:9, flexShrink:0 }} />
//       {vendorName || "Vendor"}
//     </span>
//   );
//   return (
//     <span style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:700, background:"#EEF2FF", color:"#6366F1", border:"1px solid #C7D2FE" }}>
//       <FaStore style={{ fontSize:9, flexShrink:0 }} /> Admin
//     </span>
//   );
// }

// function StatusBadge({ status }) {
//   if (!status) return null;
//   return (
//     <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${status.cls}`}>
//       {status.label}
//     </span>
//   );
// }

// // ── Delete confirm modal ──────────────────────────────────────────────────────
// function DeleteConfirmModal({ barcode, productName, onConfirm, onCancel }) {
//   if (!barcode) return null;
//   return (
//     <div style={{ position:"fixed", inset:0, zIndex:10000, background:"rgba(15,23,42,0.6)", backdropFilter:"blur(2px)", display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={onCancel}>
//       <div style={{ background:"#fff", borderRadius:16, width:"100%", maxWidth:400, padding:"28px 28px 24px", boxShadow:"0 24px 64px rgba(0,0,0,0.2)", border:"1px solid #e2e8f0" }} onClick={e => e.stopPropagation()}>
//         <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:16 }}>
//           <div style={{ width:42, height:42, borderRadius:12, background:"#FEF2F2", border:"1px solid #FECACA", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
//             <FaTrashAlt style={{ color:"#DC2626", fontSize:16 }} />
//           </div>
//           <div>
//             <p style={{ fontWeight:700, fontSize:15, color:"#0f172a", margin:0 }}>Delete from Inventory?</p>
//             <p style={{ fontSize:12, color:"#64748b", margin:"2px 0 0" }}>This cannot be undone</p>
//           </div>
//         </div>
//         <div style={{ background:"#f8fafc", borderRadius:10, padding:"10px 14px", marginBottom:20, border:"1px solid #f1f5f9" }}>
//           <p style={{ fontSize:14, fontWeight:600, color:"#1e293b", margin:0 }}>{productName}</p>
//           <p style={{ fontSize:11, color:"#94a3b8", fontFamily:"monospace", margin:"3px 0 0" }}>{barcode}</p>
//         </div>
//         <div style={{ display:"flex", gap:10 }}>
//           <button onClick={onCancel} style={{ flex:1, padding:"9px 0", borderRadius:10, border:"1px solid #e2e8f0", background:"#fff", fontSize:13, fontWeight:600, cursor:"pointer", color:"#374151" }}>Cancel</button>
//           <button onClick={onConfirm} style={{ flex:1, padding:"9px 0", borderRadius:10, border:"none", background:"#DC2626", fontSize:13, fontWeight:700, cursor:"pointer", color:"#fff" }}>Delete</button>
//         </div>
//       </div>
//     </div>
//   );
// }

// // ── Product Detail Modal — now with Fix + Print Stickers ─────────────────────
// function ProductDetailModal({ row, onClose, onSaved, setShowForm, setEditProduct, setSplitRow }) {
//   const [visible,    setVisible]    = useState(false);
//   const [tab,        setTab]        = useState("details");
//   const [printOpen,  setPrintOpen]  = useState(false);
//   const [product,    setProduct]    = useState(null);  // full product from API
//   const [loadingProd,setLoadingProd]= useState(false);

//   useEffect(() => {
//     if (!row) return;
//     const t = setTimeout(() => setVisible(true), 10);
//     const h = (e) => { if (e.key === "Escape") onClose(); };
//     window.addEventListener("keydown", h);
//     document.body.style.overflow = "hidden";
//     return () => { clearTimeout(t); window.removeEventListener("keydown", h); document.body.style.overflow = ""; };
//   }, [row, onClose]);

//   // Fetch full product record for QuickFillPanel + sticker data
//   useEffect(() => {
//     if (!row?.barcode) return;
//     setLoadingProd(true);
//     const token = getAdminToken();
//     // Try to find by barcode via diagnose endpoint (already exists)
//     fetch(`${API}/inventory/diagnose/${encodeURIComponent(row.barcode)}`, {
//       headers: token ? { Authorization: `Bearer ${token}` } : {},
//     })
//       .then(r => r.json())
//       .then(data => {
//         // Build a product-like object from what we have
//         setProduct({
//           product_name: row.product || row.barcode,
//           barcode:      row.barcode,
//           sku:          row.sku || "",
//           division:     row.division || "",
//           section:      row.section  || "",
//           department:   row.department || "",
//           hsn_code:     row.hsn_code || "",
//           source:       row.source || "admin",
//           vendor_name:  row.vendor_name || "",
//           grn_no:       row.grn_no || "",
//           has_variants: false,
//           mrp:          row.rate || 0,
//           selling_price:row.rate || 0,
//           cost_price:   row.rate || 0,
//           quantity:     row.qty  || 0,
//         });
//       })
//       .catch(() => {
//         setProduct({
//           product_name: row.product || row.barcode,
//           barcode:      row.barcode,
//           sku:          row.sku || "",
//           division:     row.division || "",
//           section:      row.section  || "",
//           department:   row.department || "",
//           hsn_code:     row.hsn_code || "",
//           source:       row.source || "admin",
//           vendor_name:  row.vendor_name || "",
//           grn_no:       row.grn_no || "",
//           has_variants: false,
//           quantity:     row.qty || 0,
//         });
//       })
//       .finally(() => setLoadingProd(false));
//   }, [row?.barcode]);

//   if (!row) return null;

//   const { base, size, color } = parseVariantLabel(row.product || "");
//   const bg         = color ? swatchBg(color) : null;
//   const colorLabel = color ? colourLabel(color) : null;
//   const qtyColor   = (row.qty||0) <= 0 ? "#EF4444" : (row.qty||0) <= 20 ? "#D97706" : "#059669";
//   const rowValue   = (row.qty||0) * (row.rate||0);

//   // Is this product missing classification?
//   const isMissingFields =
//     !row.division || !row.section || !row.department || !row.hsn_code || !row.sku;

//   // Sticker items
//   const stickerItems = [{
//     barcode:    row.barcode,
//     name:       row.product || row.barcode,
//     sku:        row.sku || "",
//     rate:       row.rate || 0,
//     division:   row.division || "",
//     size_label: size || "",
//     color:      color || "",
//   }];

//   const TABS = [
//     { key: "details", label: "Details" },
//     ...(isMissingFields ? [{ key: "fix", label: `Fix Fields` }] : []),
//   ];

//   const modal = (
//     <>
//       <div onClick={onClose} style={{ position:"fixed", inset:0, zIndex:99998, background:"rgba(10,14,22,0.65)", backdropFilter:"blur(8px)", transition:"opacity .22s ease", opacity: visible ? 1 : 0 }} />

//       <div onClick={e => e.stopPropagation()} style={{
//         position:"fixed", top:"50%", left:"50%",
//         transform: visible ? "translate(-50%,-50%) scale(1)" : "translate(-50%,-48%) scale(0.96)",
//         zIndex:99999,
//         width:"calc(100vw - 40px)", maxWidth:780,
//         maxHeight:"90vh",
//         display:"flex", flexDirection:"column",
//         borderRadius:20, background:"#fff",
//         border:"1px solid #E8ECF4",
//         boxShadow:"0 32px 80px rgba(10,14,22,0.28)",
//         overflow:"hidden",
//         transition:"transform .28s cubic-bezier(.16,1,.3,1), opacity .22s ease",
//         opacity: visible ? 1 : 0,
//       }}>

//         {/* ── Header ── */}
//         <div style={{ flexShrink:0, padding:"18px 22px 0", borderBottom:"1px solid #F1F5F9", background:"linear-gradient(135deg,#f8fafc 0%,#eef2ff 100%)" }}>
//           <div style={{ display:"flex", alignItems:"flex-start", gap:12, marginBottom:14 }}>
//             <div style={{ flex:1, minWidth:0 }}>
//               <div style={{ fontWeight:800, fontSize:17, color:"#0E1117", lineHeight:1.3, marginBottom:6, wordBreak:"break-word" }}>
//                 {base}
//                 {isMissingFields && (
//                   <span style={{ marginLeft:8, padding:"2px 8px", borderRadius:20, background:"#FFFBEB", border:"1px solid #FDE68A", color:"#D97706", fontSize:10, fontWeight:700, verticalAlign:"middle" }}>
//                     ⚠ Incomplete
//                   </span>
//                 )}
//               </div>
//               <div style={{ display:"flex", flexWrap:"wrap", gap:6, alignItems:"center" }}>
//                 {row.sku && (
//                   <span style={{ fontFamily:"monospace", fontSize:11, color:"#6366f1", background:"#EEEFFE", border:"1px solid #C5C8F8", borderRadius:6, padding:"2px 8px" }}>{row.sku}</span>
//                 )}
//                 <span style={{ fontFamily:"monospace", fontSize:11, color:"#4A5168", background:"#F1F5F9", border:"1px solid #E2E8F0", borderRadius:6, padding:"2px 8px" }}>{row.barcode}</span>
//                 <SourceBadge source={row.source} vendorName={row.vendor_name} grnNo={row.grn_no} />
//                 {(size || color) && (
//                   <span style={{ display:"inline-flex", alignItems:"center", gap:5, padding:"3px 10px", borderRadius:6, background:"#f8fafc", border:"1px solid #e2e8f0", fontSize:12, color:"#475569" }}>
//                     {size && <span style={{ fontWeight:700, color:"#6366f1" }}>{size}</span>}
//                     {size && color && <span style={{ color:"#cbd5e1" }}>|</span>}
//                     {color && <><span style={{ width:12, height:12, borderRadius:3, background:bg, border:"1px solid #e2e8f0", display:"inline-block" }} /><span>{colorLabel}</span></>}
//                   </span>
//                 )}
//               </div>
//             </div>
//             <button onClick={onClose} style={{ flexShrink:0, width:32, height:32, borderRadius:8, border:"1px solid #E8ECF4", background:"#fff", cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", fontSize:14, color:"#8C93AB" }}>
//               <FaTimes />
//             </button>
//           </div>

//           {/* Tabs + Print button */}
//           <div style={{ display:"flex", alignItems:"flex-end" }}>
//             {TABS.map(({ key, label }) => {
//               const isActive = tab === key;
//               const isFix    = key === "fix";
//               return (
//                 <button key={key} onClick={() => setTab(key)} style={{
//                   padding:"9px 20px", border:"none", cursor:"pointer",
//                   fontSize:12, fontWeight:700, borderRadius:"8px 8px 0 0", transition:"all .15s",
//                   background: isActive ? (isFix ? "#FFFBEB" : "#EEF2FF") : "transparent",
//                   color:      isActive ? (isFix ? "#D97706" : "#6366F1") : "#94a3b8",
//                   borderBottom: isActive ? `2px solid ${isFix ? "#D97706" : "#6366F1"}` : "2px solid transparent",
//                   marginBottom: -1,
//                 }}>{label}</button>
//               );
//             })}

//             {/* Print Stickers button */}
//             <button
//               onClick={() => setPrintOpen(true)}
//               style={{
//                 marginLeft:"auto", marginBottom:-1,
//                 padding:"7px 16px", border:"none", cursor:"pointer",
//                 fontSize:12, fontWeight:700, borderRadius:"8px 8px 0 0",
//                 background:"#FEF3C7", color:"#D97706",
//                 borderBottom:"2px solid #F59E0B",
//                 display:"flex", alignItems:"center", gap:6,
//               }}
//             >
//               🏷️ Print Stickers
//             </button>
//           </div>
//         </div>

//         {/* ── Body ── */}
//         <div style={{ flex:1, overflowY:"auto", minHeight:0, padding:"20px 22px 24px" }}>

//           {/* FIX TAB */}
//           {tab === "fix" && (
//             <div>
//               {/* Missing fields warning */}
//               <div style={{ marginBottom:16, padding:"14px 18px", borderRadius:12, background:"#FFFBEB", border:"1px solid #FDE68A", display:"flex", alignItems:"flex-start", gap:12 }}>
//                 <FaExclamationTriangle style={{ color:"#D97706", fontSize:18, flexShrink:0, marginTop:2 }} />
//                 <div>
//                   <div style={{ fontSize:12, fontWeight:700, color:"#78350F", marginBottom:4 }}>
//                     Missing: {[!row.division && "Division", !row.section && "Section", !row.department && "Department", !row.hsn_code && "HSN Code", !row.sku && "SKU"].filter(Boolean).join(", ")}
//                   </div>
//                   <div style={{ fontSize:12, color:"#92400E" }}>
//                     Complete these fields so this item appears correctly in reports and filters.
//                   </div>
//                 </div>
//               </div>

//               {/* GRN source note */}
//               {row.source === "grn" && (
//                 <div style={{ marginBottom:14, padding:"10px 14px", borderRadius:10, background:"#F0F9FF", border:"1px solid #BAE6FD", fontSize:12, color:"#0369A1", fontWeight:600 }}>
//                   📋 Auto-created from GRN {row.grn_no || ""} — complete classification below
//                 </div>
//               )}

//               {/* SPLIT into styles — fastest way when pattern/size differ per batch */}
//               <button
//                 onClick={() => {
//                   onClose();
//                   setSplitRow(row);
//                 }}
//                 style={{
//                   width:"100%", padding:"14px 18px", marginBottom:10,
//                   borderRadius:14, border:"2px solid #6366f1", cursor:"pointer",
//                   background:"#EEF2FF",
//                   display:"flex", alignItems:"center", gap:10,
//                   transition:"opacity .15s",
//                 }}>
//                 <span style={{ fontSize:20 }}>✂️</span>
//                 <div style={{ textAlign:"left" }}>
//                   <div style={{ fontSize:13, fontWeight:800, color:"#4338CA" }}>Split into Styles (Fastest)</div>
//                   <div style={{ fontSize:11, color:"#6366F1", marginTop:2 }}>
//                     Plain / Polka Dots / Printed — define all styles in one screen
//                   </div>
//                 </div>
//               </button>

//               {/* OR label */}
//               <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:10 }}>
//                 <div style={{ flex:1, height:1, background:"#e2e8f0" }}/>
//                 <span style={{ fontSize:11, color:"#94a3b8", fontWeight:600 }}>OR — same pattern, just fix fields</span>
//                 <div style={{ flex:1, height:1, background:"#e2e8f0" }}/>
//               </div>

//               {/* Complete Product Details → opens InventoryProductForm */}
//               <button
//                 onClick={() => {
//                   onClose();
//                   setEditProduct({
//                     id:          row.id || row._id || "",
//                     barcode:     row.barcode || "",
//                     description: row.product || "",
//                     rate:        row.rate || 0,
//                     mrp:         row.mrp  || 0,
//                     stockQty:    row.qty  || 0,
//                     division:    row.division   || "",
//                     department:  row.department || "",
//                     section:     row.section    || "",
//                     sku:         row.sku        || "",
//                     product_type: row.product_type || "garment",
//                     category1:   row.category1  || "",
//                     category2:   row.category2  || "",
//                     category3:   row.category3  || "",
//                     category4:   row.category4  || "",
//                     category5:   row.category5  || "",
//                     category6:   row.category6  || "",
//                     grn_date:    row.grn_date   || "",
//                     has_variants: row.has_variants || false,
//                     variants:    row.variants   || [],
//                   });
//                   setShowForm(true);
//                 }}
//                 style={{
//                   width:"100%", padding:"14px 18px",
//                   borderRadius:14, border:"none", cursor:"pointer",
//                   background:"linear-gradient(135deg,#6366f1,#4f46e5)",
//                   display:"flex", alignItems:"center", gap:10,
//                   transition:"opacity .15s",
//                 }}
//                 onMouseEnter={e => e.currentTarget.style.opacity="0.9"}
//                 onMouseLeave={e => e.currentTarget.style.opacity="1"}
//               >
//                 <FaEdit style={{ color:"#fff", fontSize:14 }} />
//                 <span style={{ fontSize:13, fontWeight:700, color:"#fff" }}>Complete Product Details</span>
//                 <span style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginLeft:"auto" }}>{row.product}</span>
//               </button>
//             </div>
//           )}

//           {/* DETAILS TAB */}
//           {tab === "details" && (
//             <>
//               {/* GRN / Vendor strip */}
//               {row.source === "grn" && (
//                 <div style={{ display:"flex", alignItems:"center", gap:10, padding:"12px 16px", background:"#FFFBEB", borderRadius:10, border:"1px solid #FDE68A", marginBottom:18 }}>
//                   <FaClipboardList style={{ color:"#D97706", fontSize:18, flexShrink:0 }} />
//                   <div>
//                     <div style={{ fontSize:10, color:"#92400E", fontWeight:700, textTransform:"uppercase", letterSpacing:"0.5px" }}>Added via GRN Inward</div>
//                     <div style={{ fontSize:14, fontWeight:700, color:"#78350F", marginTop:1 }}>{row.grn_no || "—"}{row.vendor_name ? ` · ${row.vendor_name}` : ""}</div>
//                   </div>
//                 </div>
//               )}
//               {row.source === "vendor" && row.vendor_name && (
//                 <div style={{ display:"flex", alignItems:"center", gap:10, padding:"12px 16px", background:"#F0FDF4", borderRadius:10, border:"1px solid #BBF7D0", marginBottom:18 }}>
//                   <FaUserTie style={{ color:"#16A34A", fontSize:18, flexShrink:0 }} />
//                   <div>
//                     <div style={{ fontSize:10, color:"#86EFAC", fontWeight:700, textTransform:"uppercase", letterSpacing:"0.5px" }}>Supplied by Vendor</div>
//                     <div style={{ fontSize:14, fontWeight:700, color:"#15803D", marginTop:1 }}>{row.vendor_name}</div>
//                   </div>
//                 </div>
//               )}

//               {/* Classification */}
//               <div style={{ fontSize:10, fontWeight:700, color:"#94a3b8", textTransform:"uppercase", letterSpacing:"0.8px", marginBottom:10 }}>Classification</div>
//               <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8, marginBottom:18 }}>
//                 {[
//                   { label:"Division",   value:row.division },
//                   { label:"Section",    value:row.section  },
//                   { label:"Department", value:row.department },
//                 ].map(({ label, value }) => (
//                   <div key={label} style={{ background: value ? "#F8FAFC" : "#FFF7ED", borderRadius:10, padding:"10px 14px", border: value ? "1px solid #F1F5F9" : "1px solid #FED7AA" }}>
//                     <div style={{ fontSize:9, color:"#94a3b8", marginBottom:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>{label}</div>
//                     <div style={{ fontSize:13, fontWeight:700, color: value ? "#1e293b" : "#D97706" }}>{value || "—"}</div>
//                   </div>
//                 ))}
//               </div>

//               <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8, marginBottom:18 }}>
//                 {[
//                   { label:"HSN Code", value:row.hsn_code },
//                   { label:"SKU",      value:row.sku, mono:true },
//                   { label:"Source",   value:row.source || "admin" },
//                 ].map(({ label, value, mono }) => (
//                   <div key={label} style={{ background:"#F8FAFC", borderRadius:10, padding:"10px 14px", border:"1px solid #F1F5F9" }}>
//                     <div style={{ fontSize:9, color:"#94a3b8", marginBottom:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>{label}</div>
//                     <div style={{ fontSize:13, fontWeight:700, color: value ? "#1e293b" : "#cbd5e1", fontFamily: mono ? "monospace" : "inherit" }}>{value || "—"}</div>
//                   </div>
//                 ))}
//               </div>

//               {/* Stock & Pricing */}
//               <div style={{ fontSize:10, fontWeight:700, color:"#94a3b8", textTransform:"uppercase", letterSpacing:"0.8px", marginBottom:10 }}>Stock & Pricing</div>
//               <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8 }}>
//                 <div style={{ background:"#f8fafc", borderRadius:10, padding:"16px 12px", textAlign:"center", border:"1px solid #f1f5f9" }}>
//                   <div style={{ fontSize:28, fontWeight:800, color:qtyColor, lineHeight:1.1 }}>{(row.qty||0).toLocaleString()}</div>
//                   <div style={{ fontSize:10, color:"#94a3b8", marginTop:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>Qty in Stock</div>
//                 </div>
//                 <div style={{ background:"#f8fafc", borderRadius:10, padding:"16px 12px", textAlign:"center", border:"1px solid #f1f5f9" }}>
//                   <div style={{ fontSize: row.rate > 0 ? 20 : 26, fontWeight:800, color:"#d97706", lineHeight:1.1 }}>
//                     {row.rate > 0 ? `₹${row.rate.toLocaleString("en-IN", {minimumFractionDigits:2})}` : "—"}
//                   </div>
//                   <div style={{ fontSize:10, color:"#94a3b8", marginTop:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>Rate</div>
//                 </div>
//                 <div style={{ background: rowValue > 0 ? "#eef2ff" : "#f8fafc", borderRadius:10, padding:"16px 12px", textAlign:"center", border: rowValue > 0 ? "1px solid #c7d2fe" : "1px solid #f1f5f9" }}>
//                   <div style={{ fontSize: rowValue > 0 ? 18 : 26, fontWeight:800, color: rowValue > 0 ? "#6366f1" : "#cbd5e1", lineHeight:1.1 }}>
//                     {rowValue > 0 ? `₹${rowValue.toLocaleString("en-IN", {minimumFractionDigits:2})}` : "—"}
//                   </div>
//                   <div style={{ fontSize:10, color:"#94a3b8", marginTop:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>Stock Value</div>
//                 </div>
//               </div>

//               {row.status && (
//                 <div style={{ marginTop:14 }}>
//                   <StatusBadge status={row.status} />
//                 </div>
//               )}
//             </>
//           )}
//         </div>

//         {/* ── Footer ── */}
//         <div style={{ flexShrink:0, padding:"12px 22px", borderTop:"1px solid #f1f5f9", display:"flex", justifyContent:"space-between", alignItems:"center", background:"#fafafa" }}>
//           <div style={{ display:"flex", gap:8 }}>
//             {isMissingFields && tab !== "fix" && (
//               <button
//                 onClick={() => setTab("fix")}
//                 style={{ padding:"7px 16px", borderRadius:8, border:"1px solid #FDE68A", background:"#FFFBEB", fontSize:12, fontWeight:700, cursor:"pointer", color:"#D97706", display:"flex", alignItems:"center", gap:6 }}
//               >
//                 <FaEdit size={11} /> Fix Fields
//               </button>
//             )}
//             <button
//               onClick={() => setPrintOpen(true)}
//               style={{ padding:"7px 16px", borderRadius:8, border:"1px solid #FDE68A", background:"#FEF3C7", fontSize:12, fontWeight:700, cursor:"pointer", color:"#D97706", display:"flex", alignItems:"center", gap:6 }}
//             >
//               🏷️ Print Sticker
//             </button>
//           </div>
//           <button onClick={onClose} style={{ padding:"8px 22px", borderRadius:8, border:"1px solid #e2e8f0", background:"#fff", fontSize:13, fontWeight:600, cursor:"pointer", color:"#374151" }}>
//             Close
//           </button>
//         </div>
//       </div>

//       {/* Sticker Print Modal */}
//       {printOpen && (
//         <BarcodeStickerPrint
//           items={stickerItems}
//           onClose={() => setPrintOpen(false)}
//           storeName=""
//         />
//       )}
//     </>
//   );

//   return ReactDOM.createPortal(modal, document.body);
// }

// // ═══════════════════════════════════════════════════════════════════════════════
// // MAIN COMPONENT
// // ═══════════════════════════════════════════════════════════════════════════════
// export default function InventoryCurrentStockList() {
//   const [division,     setDivision]     = useState("");
//   const [section,      setSection]      = useState("");
//   const [department,   setDepartment]   = useState("");
//   const [search,       setSearch]       = useState("");
//   const [sourceFilter, setSourceFilter] = useState("all");
//   const [vendorFilter, setVendorFilter] = useState("");
//   const [selectedRow,  setSelectedRow]  = useState(null);
//   const [showForm,     setShowForm]     = useState(false);
//   const [splitRow,     setSplitRow]     = useState(null);
//   const [editProduct,  setEditProduct]  = useState(null);
//   const [deleteTarget, setDeleteTarget] = useState(null);
//   const [deleting,     setDeleting]     = useState(false);

//   const [divisions,   setDivisions]   = useState([]);
//   const [sections,    setSections]    = useState([]);
//   const [departments, setDepartments] = useState([]);
//   const [sectionMap,  setSectionMap]  = useState({});
//   const [deptMap,     setDeptMap]     = useState({});
//   const [metaLoading, setMetaLoading] = useState(true);

//   const [data,    setData]    = useState([]);
//   const [loading, setLoading] = useState(false);
//   const [error,   setError]   = useState(null);

//   useEffect(() => {
//     const fetchMeta = async () => {
//       setMetaLoading(true);
//       try {
//         // ── FIXED: this used to call /api/products/public with no query
//         // string. That endpoint is the PUBLIC customer-facing catalog and
//         // now requires an explicit ?tenant= identifier (public endpoints
//         // must be tenant-scoped too — there's no login to derive tenant
//         // from). This page is an authenticated HQ admin screen; it already
//         // has a Bearer token, so it uses the authenticated, already-
//         // tenant-scoped inventory endpoint instead — no query param
//         // needed, tenant comes from the JWT via get_hq_tenant.
//         //
//         // limit=1000 to actually cover the full catalog for building filter
//         // dropdowns — the endpoint's default (200) could silently omit
//         // divisions/sections that only appear later in a large catalog.
//         const token = getAdminToken();
//         const res = await fetch(`${API}/inventory/products/?limit=1000`, {
//           headers: token ? { Authorization: `Bearer ${token}` } : {},
//         });
//         if (!res.ok) throw new Error();
//         const json = await res.json();
//         const products = json.data || [];
//         const divSet = new Set();
//         const secMap = {};
//         const deptMapLocal = {};
//         for (const p of products) {
//           const d = p.division || "", s = p.section || "", dp = p.department || "";
//           if (d) { divSet.add(d); if (!secMap[d]) secMap[d] = new Set(); if (s) secMap[d].add(s); }
//           if (s) { if (!deptMapLocal[s]) deptMapLocal[s] = new Set(); if (dp) deptMapLocal[s].add(dp); }
//         }
//         setDivisions([...divSet].sort());
//         setSectionMap(Object.fromEntries(Object.entries(secMap).map(([k,v])=>[k,[...v].sort()])));
//         setDeptMap(Object.fromEntries(Object.entries(deptMapLocal).map(([k,v])=>[k,[...v].sort()])));
//       } catch { setError("Could not load filter options."); }
//       finally { setMetaLoading(false); }
//     };
//     fetchMeta();
//   }, []);

//   useEffect(() => { setSections(division && sectionMap[division] ? sectionMap[division] : []); setSection(""); setDepartment(""); }, [division, sectionMap]);
//   useEffect(() => { setDepartments(section && deptMap[section] ? deptMap[section] : []); setDepartment(""); }, [section, deptMap]);

//   const fetchData = useCallback(async () => {
//     setLoading(true); setError(null);
//     try {
//       const params = new URLSearchParams();
//       if (division)   params.append("division",   division);
//       if (section)    params.append("section",    section);
//       if (department) params.append("department", department);
//       if (search)     params.append("search",     search);

//       const token = getAdminToken();
//       const res = await fetch(`${API}/inventory/current-stock?${params.toString()}`, {
//         headers: { Authorization: `Bearer ${token}` },
//       });
//       if (!res.ok) throw new Error();
//       const json = await res.json();
//       setData((json.data || []).map(r => ({ ...r, /* unchanged */ })));
//     } catch { setError("Could not load stock data."); }
//     finally { setLoading(false); }
//   }, [division, section, department, search]);

//   useEffect(() => { fetchData(); }, [fetchData]);

//   const handleDeleteConfirm = async () => {
//     if (!deleteTarget) return;
//     setDeleting(true);
//     try {
//       const token = getAdminToken();
//       const res = await fetch(`${API}/inventory/delete/${encodeURIComponent(deleteTarget.barcode)}`, {
//         method: "DELETE",
//         headers: { Authorization: `Bearer ${token}` },
//       });
//       if (!res.ok) { const err = await res.json().catch(()=>({})); alert(`❌ Delete failed: ${err.detail || res.status}`); return; }
//       setDeleteTarget(null);
//       fetchData();
//     } catch { alert("❌ Network error."); }
//     finally { setDeleting(false); }
//   };

//   const vendorNames = React.useMemo(() => {
//     const names = new Set(data.filter(r => r.source === "vendor" && r.vendor_name).map(r => r.vendor_name));
//     return [...names].sort();
//   }, [data]);

//   const sourceCounts = React.useMemo(() => ({
//     all:    data.length,
//     admin:  data.filter(r => r.source === "admin").length,
//     vendor: data.filter(r => r.source === "vendor").length,
//     grn:    data.filter(r => r.source === "grn").length,
//   }), [data]);

//   const filtered = React.useMemo(() => {
//     let rows = data;
//     if (sourceFilter !== "all") rows = rows.filter(r => (r.source || "admin") === sourceFilter);
//     if (vendorFilter) rows = rows.filter(r => r.vendor_name === vendorFilter);
//     return rows;
//   }, [data, sourceFilter, vendorFilter]);

//   const inStock    = filtered.filter(r => r.status?.label === "In Stock").length;
//   const lowStock   = filtered.filter(r => r.status?.label === "Low Stock").length;
//   const outStock   = filtered.filter(r => r.status?.label === "Out of Stock").length;
//   const totalValue = filtered.filter(r => (r.qty||0) > 0).reduce((s,r) => s + r.qty * r.rate, 0);

//   const tabStyle = (key, activeColor) => ({
//     padding:"6px 14px", fontSize:12, fontWeight:700, borderRadius:8,
//     cursor:"pointer", border:"none", transition:"all .15s",
//     background: sourceFilter === key ? activeColor : "#F1F5F9",
//     color:      sourceFilter === key ? "#fff"       : "#64748B",
//   });

//   return (
//     <>
//       <ProductDetailModal
//         row={selectedRow}
//         onClose={() => setSelectedRow(null)}
//         onSaved={fetchData}
//         setShowForm={setShowForm}
//         setEditProduct={setEditProduct}
//         setSplitRow={setSplitRow}
//       />
//       <DeleteConfirmModal
//         barcode={deleteTarget?.barcode}
//         productName={deleteTarget?.product}
//         onConfirm={handleDeleteConfirm}
//         onCancel={() => !deleting && setDeleteTarget(null)}
//       />

//       <div className="h-full min-h-0 overflow-hidden px-3 sm:px-4 lg:px-6 py-4 flex flex-col gap-4">

//         {/* Header */}
//         <div className="flex items-center justify-between shrink-0">
//           <div className="flex items-center gap-3">
//             <div className="p-2 bg-indigo-600 rounded-xl"><FaBoxes className="text-white text-lg" /></div>
//             <div>
//               <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-tight">Central Stock List</h1>
//               <p className="text-xs text-slate-500">{filtered.length} items · Central Inventory (HQ)</p>
//             </div>
//           </div>
//           <div className="flex items-center gap-2">
//             <button onClick={fetchData} disabled={loading}
//               className="flex items-center gap-2 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-600 text-sm font-medium transition-colors disabled:opacity-50">
//               <FaSyncAlt className={loading ? "animate-spin" : ""} /> Refresh
//             </button>
//             <button onClick={() => { setEditProduct(null); setShowForm(true); }}
//               className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold transition-colors shadow-sm">
//               <FaPlus className="text-xs" /> Add Product
//             </button>
//           </div>
//         </div>

//         {error && (
//           <div className="shrink-0 px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
//             <span className="font-semibold">Error:</span> {error}
//           </div>
//         )}

//         {/* KPI pills */}
//         <div className="flex gap-2 flex-wrap shrink-0">
//           {[
//             { label:"In Stock",     count:inStock,  cls:"bg-emerald-50 text-emerald-700 border-emerald-200" },
//             { label:"Low Stock",    count:lowStock, cls:"bg-amber-50 text-amber-700 border-amber-200" },
//             { label:"Out of Stock", count:outStock, cls:"bg-rose-50 text-rose-700 border-rose-200" },
//           ].map(p => (
//             <span key={p.label} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold ${p.cls}`}>
//               <span className="text-base font-bold tabular-nums">{p.count}</span> {p.label}
//             </span>
//           ))}
//           <div style={{ marginLeft:"auto", display:"flex", alignItems:"center", gap:4, padding:"4px 12px", borderRadius:24, background:"#EEF2FF", border:"1px solid #C7D2FE", fontSize:12, fontWeight:700, color:"#4F46E5" }}>
//             <FaWarehouse style={{ fontSize:11 }} />
//             Stock Value: ₹{totalValue.toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}
//           </div>
//         </div>

//         {/* Source tabs */}
//         <div className="flex gap-2 shrink-0 flex-wrap items-center">
//           <span style={{ fontSize:11, color:"#94A3B8", fontWeight:700 }}>SOURCE</span>
//           <button onClick={() => { setSourceFilter("all"); setVendorFilter(""); }}    style={tabStyle("all",    "#6366F1")}>All ({sourceCounts.all})</button>
//           <button onClick={() => { setSourceFilter("admin"); setVendorFilter(""); }}  style={tabStyle("admin",  "#6366F1")}>Admin ({sourceCounts.admin})</button>
//           <button onClick={() => { setSourceFilter("vendor"); }}                      style={tabStyle("vendor", "#059669")}>🏪 Vendor ({sourceCounts.vendor})</button>
//           <button onClick={() => { setSourceFilter("grn"); setVendorFilter(""); }}    style={tabStyle("grn",    "#D97706")}>📋 GRN Inward ({sourceCounts.grn})</button>
//           {sourceFilter === "vendor" && vendorNames.length > 0 && (
//             <>
//               <span style={{ fontSize:11, color:"#94A3B8", fontWeight:700, marginLeft:8 }}>VENDOR</span>
//               <div style={{ position:"relative", display:"flex", alignItems:"center" }}>
//                 <FaUserTie style={{ position:"absolute", left:10, color:"#059669", fontSize:11, pointerEvents:"none" }} />
//                 <select value={vendorFilter} onChange={e => setVendorFilter(e.target.value)}
//                   style={{ paddingLeft:28, paddingRight:28, paddingTop:6, paddingBottom:6, fontSize:12, fontWeight:700, borderRadius:8, border:"1px solid #A7F3D0", background:vendorFilter?"#ECFDF5":"#F0FDF4", color:vendorFilter?"#059669":"#6B7280", cursor:"pointer", appearance:"none", outline:"none" }}>
//                   <option value="">All Vendors</option>
//                   {vendorNames.map(n => <option key={n} value={n}>{n}</option>)}
//                 </select>
//                 <FaChevronDown style={{ position:"absolute", right:10, color:"#94A3B8", fontSize:10, pointerEvents:"none" }} />
//               </div>
//               {vendorFilter && <button onClick={() => setVendorFilter("")} style={{ fontSize:11, color:"#94A3B8", background:"none", border:"none", cursor:"pointer", fontWeight:700 }}>✕ Clear</button>}
//             </>
//           )}
//         </div>

//         {/* Filters */}
//         <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-white p-3 sm:p-4 rounded-2xl shadow-sm shrink-0 border border-slate-200">
//           <FilterSelect icon={<FaLayerGroup className="text-slate-500 text-xs" />} label="Division"   value={division}   onChange={setDivision}   options={divisions}   disabled={metaLoading} placeholder={metaLoading?"Loading…":"All Divisions"} />
//           <FilterSelect icon={<FaFilter className="text-slate-500 text-xs" />}    label="Section"    value={section}    onChange={setSection}    options={sections}    disabled={!division||sections.length===0} placeholder={division&&sections.length===0?"No sections":"All Sections"} />
//           <FilterSelect icon={<FaBuilding className="text-slate-500 text-xs" />}  label="Department" value={department} onChange={setDepartment} options={departments} disabled={!section||departments.length===0} placeholder={section&&departments.length===0?"No departments":"All Departments"} />
//           <div className="sm:col-span-2 lg:col-span-1">
//             <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide">Search</label>
//             <div className="flex items-center gap-2 bg-slate-50 rounded-xl px-3 border border-slate-200 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 transition-all">
//               <FaSearch className="text-slate-400 shrink-0 text-xs" />
//               <input type="text" placeholder="Barcode / SKU / Product / Vendor / GRN"
//                 className="bg-transparent outline-none py-2 w-full text-sm"
//                 value={search} onChange={e => setSearch(e.target.value)} />
//               {search && <button onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-600 text-xs">✕</button>}
//             </div>
//           </div>
//         </div>

//         {/* Table */}
//         <div className="bg-white rounded-2xl shadow-sm flex-1 min-h-0 overflow-hidden border border-slate-200">
//           <div className="h-full overflow-auto">
//             <table className="w-full text-sm min-w-[1220px]">
//               <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
//                 <tr>
//                   {[
//                     { col:"Barcode", align:"left" }, { col:"SKU", align:"left" },
//                     { col:"Product", align:"left" }, { col:"Added By", align:"left" },
//                     { col:"Division", align:"left" }, { col:"Section", align:"left" },
//                     { col:"Dept", align:"left" }, { col:"Variant", align:"left" },
//                     { col:"Qty", align:"right" }, { col:"Rate", align:"right" },
//                     { col:"Value", align:"right" }, { col:"Status", align:"left" },
//                     { col:"Actions", align:"right" },
//                   ].map(({ col, align }) => (
//                     <th key={col} className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wider whitespace-nowrap" style={{ textAlign:align }}>{col}</th>
//                   ))}
//                 </tr>
//               </thead>

//               <tbody className="divide-y divide-slate-100">
//                 {loading ? (
//                   <tr><td colSpan={13} className="p-10 text-center">
//                     <div className="flex flex-col items-center gap-2 text-slate-400">
//                       <FaSyncAlt className="animate-spin text-xl text-indigo-400" />
//                       <span className="text-sm">Loading stock data…</span>
//                     </div>
//                   </td></tr>
//                 ) : filtered.length === 0 ? (
//                   <tr><td colSpan={13} className="p-10 text-center">
//                     <div className="flex flex-col items-center gap-2 text-slate-400">
//                       <FaBoxes className="text-3xl opacity-30" />
//                       <span className="text-sm">No stock found</span>
//                     </div>
//                   </td></tr>
//                 ) : filtered.map((row, i) => {
//                   const { base, size, color } = parseVariantLabel(row.product || "");
//                   const hasVariant = size || color;
//                   const rowValue   = (row.qty||0) * (row.rate||0);
//                   const isMissing  = !row.division || !row.section || !row.department || !row.hsn_code || !row.sku;
//                   const rowBg      = row.source === "grn" ? "hover:bg-amber-50/40" : "hover:bg-indigo-50/40";

//                   return (
//                     <tr key={i} className={`transition-colors ${rowBg}`}>
//                       <td className="px-3 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">{row.barcode}</td>
//                       <td className="px-3 py-3 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">{row.sku || <span className="text-slate-300">—</span>}</td>
//                       <td className="px-3 py-3 min-w-[180px] max-w-[260px]">
//                         <span className="font-medium text-slate-800 leading-snug">{base}</span>
//                         {isMissing && <span className="ml-1.5 text-[9px] font-bold text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full">⚠ Fix</span>}
//                         {row.source === "grn" && row.grn_no && (
//                           <p className="font-mono text-[10px] text-amber-600 mt-0.5">{row.grn_no}</p>
//                         )}
//                       </td>
//                       <td className="px-3 py-3 whitespace-nowrap">
//                         <SourceBadge source={row.source} vendorName={row.vendor_name} grnNo={row.grn_no} />
//                       </td>
//                       <td className="px-3 py-3 whitespace-nowrap text-slate-600 text-xs">{row.division   || <span className="text-slate-300">—</span>}</td>
//                       <td className="px-3 py-3 whitespace-nowrap text-slate-600 text-xs">{row.section    || <span className="text-slate-300">—</span>}</td>
//                       <td className="px-3 py-3 whitespace-nowrap text-slate-600 text-xs">{row.department || <span className="text-slate-300">—</span>}</td>
//                       <td className="px-3 py-3 whitespace-nowrap">
//                         {hasVariant ? <VariantBadge size={size} color={color} /> : <span className="text-slate-300 text-xs">—</span>}
//                       </td>
//                       <td className="px-3 py-3 text-right font-bold whitespace-nowrap tabular-nums"
//                         style={{ color:(row.qty||0)<=0?"#EF4444":(row.qty||0)<=20?"#D97706":"#0F172A" }}>
//                         {(row.qty||0).toLocaleString()}
//                       </td>
//                       <td className="px-3 py-3 text-right text-slate-500 text-xs whitespace-nowrap tabular-nums">
//                         {row.rate > 0 ? `₹${row.rate.toLocaleString("en-IN",{minimumFractionDigits:2})}` : <span className="text-slate-300">—</span>}
//                       </td>
//                       <td className="px-3 py-3 text-right text-xs font-semibold whitespace-nowrap tabular-nums" style={{ color:rowValue>0?"#6366F1":"#CBD5E1" }}>
//                         {rowValue > 0 ? `₹${rowValue.toLocaleString("en-IN",{minimumFractionDigits:2})}` : "—"}
//                       </td>
//                       <td className="px-3 py-3 whitespace-nowrap"><StatusBadge status={row.status} /></td>
//                       <td className="px-3 py-3 text-right whitespace-nowrap">
//                         <div className="inline-flex items-center gap-1.5">
//                           <button type="button"
//                             className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-all"
//                             onClick={() => setSelectedRow(row)}>
//                             View
//                           </button>
//                           <button type="button"
//                             className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-600 text-xs font-semibold hover:bg-rose-100 transition-all"
//                             onClick={() => setDeleteTarget({ barcode: row.barcode, product: row.product })}
//                             title="Remove from inventory">
//                             <FaTrashAlt style={{ fontSize:11 }} />
//                           </button>
//                         </div>
//                       </td>
//                     </tr>
//                   );
//                 })}
//               </tbody>

//               {filtered.length > 0 && (
//                 <tfoot className="border-t-2 border-slate-200 bg-slate-50 sticky bottom-0">
//                   <tr>
//                     <td colSpan={8} className="px-3 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">
//                       {filtered.length} items
//                       {vendorFilter && <span style={{ marginLeft:8, color:"#059669" }}>· {vendorFilter}</span>}
//                       {sourceFilter === "grn" && <span style={{ marginLeft:8, color:"#D97706" }}>· GRN Inward</span>}
//                     </td>
//                     <td className="px-3 py-3 text-right text-xs font-bold text-slate-700 tabular-nums">
//                       {filtered.reduce((s,r) => s+(r.qty||0), 0).toLocaleString()}
//                     </td>
//                     <td />
//                     <td className="px-3 py-3 text-right text-xs font-bold text-indigo-700 tabular-nums">
//                       ₹{totalValue.toLocaleString("en-IN",{minimumFractionDigits:2})}
//                     </td>
//                     <td colSpan={2} />
//                   </tr>
//                 </tfoot>
//               )}
//             </table>
//           </div>
//         </div>
//       </div>

//       {/* ── Split Product Modal ── */}
//       {splitRow && (
//         <SplitProductModal
//           row={splitRow}
//           onClose={() => setSplitRow(null)}
//           onDone={fetchData}
//         />
//       )}

//       {/* ── Inventory Product Form (Add / Edit) ── */}
//       {showForm && (
//         <div className="fixed inset-0 z-[9999] overflow-y-auto bg-slate-50">
//           <InventoryProductForm
//             initialData={editProduct}
//             onSave={() => {
//               setShowForm(false);
//               setEditProduct(null);
//               fetchData();
//             }}
//             onCancel={() => {
//               setShowForm(false);
//               setEditProduct(null);
//             }}
//           />
//         </div>
//       )}
//     </>
//   );
// }

// function FilterSelect({ label, icon, value, onChange, options, disabled, placeholder }) {
//   return (
//     <div className="min-w-0">
//       <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide">{label}</label>
//       <div className={`relative flex items-center gap-2 rounded-xl px-3 border transition-all ${disabled?"bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed":"bg-slate-50 border-slate-200 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100"}`}>
//         {icon}
//         <select className="bg-transparent outline-none py-2 w-full text-sm min-w-0 appearance-none pr-6"
//           value={value} onChange={e => onChange(e.target.value)} disabled={disabled}>
//           <option value="">{placeholder || `All ${label}s`}</option>
//           {(options||[]).map(o => <option key={o} value={o}>{o}</option>)}
//         </select>
//         <FaChevronDown className="absolute right-3 text-slate-400 text-xs pointer-events-none" />
//       </div>
//     </div>
//   );
// }


import React, { useEffect, useState, useCallback } from "react";
import {
  FaFilter, FaSearch, FaBoxes, FaLayerGroup, FaBuilding,
  FaSyncAlt, FaChevronDown, FaWarehouse, FaTimes, FaTag,
  FaStore, FaUserTie, FaTrashAlt, FaClipboardList, FaEdit,
  FaPrint, FaExclamationTriangle, FaPlus, FaSlidersH, FaFileImport, FaDownload,
  FaTags, FaCamera,
} from "react-icons/fa";
import QuickFillPanel from "../Quickfillpanel";
import BarcodeStickerPrint from "../Barcodestickerprint.jsx";
import BarcodeScanModal from "../common/BarcodeScanModal";
import ReactDOM from "react-dom";
import InventoryProductForm from "./Inventoryproductform.jsx";
import SplitProductModal from "./Splitproductmodal.jsx";
import InventoryBulkImport from "./InventoryBulkImport.jsx";
import InventoryStockIntake from "./InventoryStockIntake.jsx";

const API = APP_API_URL;

// ── Shared auth token lookup — keeps the same fallback order used
// elsewhere in this app (admin_token → access_token → token) so this
// component matches how the rest of the authenticated pages resolve it.
function getAdminToken() {
  return (
    localStorage.getItem("admin_token")  ||
    localStorage.getItem("access_token") ||
    localStorage.getItem("token")        ||
    ""
  );
}

// ── Barcode helpers ───────────────────────────────────────────────────────────
// A row "needs a barcode" when it has no scannable code yet, or only a GRN blob
// code (ITEM/…, WALKIN/…, or anything with a slash). FMCG products that already
// carry a real 8-13 digit manufacturer barcode are considered done.
function isRealManufacturerBarcode(bc = "") {
  const s = (bc || "").trim();
  return /^\d{8,13}$/.test(s);
}
function isBlobBarcode(bc = "") {
  const s = (bc || "").trim();
  return !s || s.startsWith("ITEM/") || s.startsWith("WALKIN/") || s.includes("/");
}
function rowNeedsBarcode(row) {
  const bc = (row.barcode || "").trim();
  if (isRealManufacturerBarcode(bc)) return false; // real FMCG/EAN code — leave it
  return isBlobBarcode(bc);
}

async function callGenerateBarcode(productId) {
  const token = getAdminToken();
  return fetch(`${API}/inventory/products/generate-barcode/${encodeURIComponent(productId)}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

// ── Colour helpers ────────────────────────────────────────────────────────────
const colourLabel = (raw = "") => {
  if (!raw) return null;
  const cleaned = raw.replace(/^#/, "").trim();
  return /^[0-9A-Fa-f]{3,6}$/.test(cleaned) ? `#${cleaned}` : cleaned;
};
const swatchBg = (raw = "") => {
  const cleaned = raw.replace(/^#/, "").trim();
  return /^[0-9A-Fa-f]{3,6}$/.test(cleaned) ? `#${cleaned}` : raw;
};

function parseVariantLabel(productLabel = "") {
  const parts = productLabel.split(" | ");
  const base  = parts[0] || productLabel;
  const size  = parts.length === 3 ? parts[1] : null;
  const color = parts.length >= 2 ? parts[parts.length - 1] : null;
  const isColour = color && (/^#?[0-9A-Fa-f]{3,6}$/.test(color) || /^[A-Za-z\s]+$/.test(color));
  return { base, size, color: isColour ? color : null };
}

function VariantBadge({ size, color }) {
  if (!size && !color) return null;
  const label = colourLabel(color);
  const bg    = color ? swatchBg(color) : null;
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 whitespace-nowrap">
      {size && <span className="font-semibold text-indigo-700">{size}</span>}
      {size && color && <span className="text-slate-300">|</span>}
      {color && (
        <>
          <span className="inline-block w-3 h-3 rounded-sm border border-slate-300 shrink-0" style={{ background: bg }} />
          <span>{label}</span>
        </>
      )}
    </span>
  );
}

function SourceBadge({ source, vendorName, grnNo }) {
  if (source === "grn") return (
    <span style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:700, background:"#FFFBEB", color:"#D97706", border:"1px solid #FDE68A", maxWidth:160, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} title={grnNo || "GRN Inward"}>
      <FaClipboardList style={{ fontSize:9, flexShrink:0 }} />
      {grnNo ? `GRN · ${grnNo.split("/")[1] || grnNo}` : "GRN Inward"}
    </span>
  );
  if (source === "vendor") return (
    <span style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:700, background:"#ECFDF5", color:"#059669", border:"1px solid #A7F3D0", maxWidth:160, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} title={vendorName}>
      <FaUserTie style={{ fontSize:9, flexShrink:0 }} />
      {vendorName || "Vendor"}
    </span>
  );
  if (source === "data_hub_import") return (
    <span style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:700, background:"#EFF6FF", color:"#2563EB", border:"1px solid #BFDBFE", maxWidth:200, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} title={vendorName || "Historical Data Import"}>
      <FaFileImport style={{ fontSize:9, flexShrink:0 }} />
      {vendorName ? `Imported · ${vendorName}` : "Historical Import"}
    </span>
  );
  return (
    <span style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", borderRadius:20, fontSize:10, fontWeight:700, background:"#EEF2FF", color:"#6366F1", border:"1px solid #C7D2FE" }}>
      <FaStore style={{ fontSize:9, flexShrink:0 }} /> Admin
    </span>
  );
}

function StatusBadge({ status }) {
  if (!status) return null;
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${status.cls}`}>
      {status.label}
    </span>
  );
}

// ── Delete confirm modal ──────────────────────────────────────────────────────
const DEFAULT_LABEL_FIELDS = ["store_name", "barcode", "product_name", "design_no", "aging", "brand", "category", "mrp", "size"];
const LABEL_FIELD_OPTIONS = [
  ["store_name", "Store name"], ["barcode", "Barcode"], ["product_name", "Product name"],
  ["design_no", "Design No."], ["aging", "GRN aging"], ["brand", "Brand"],
  ["category", "Category"], ["mrp", "MRP"], ["size", "Size"], ["color", "Color"],
  ["vendor", "Vendor"], ["division", "Division"], ["section", "Section"], ["department", "Department"],
];
const labelName = (id) => LABEL_FIELD_OPTIONS.find(([key]) => key === id)?.[1] || id;

function BarcodeLabelSettingsModal({ fields, saving, error, onChange, onSave, onClose }) {
  const toggleField = (field) => {
    if (field === "barcode") return;
    if (fields.includes(field)) onChange(fields.filter((item) => item !== field));
    else if (fields.length < 12) onChange([...fields, field]);
  };
  const move = (index, direction) => {
    const next = [...fields];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  return ReactDOM.createPortal(
    <div className="fixed inset-0 z-[100001] grid place-items-center bg-slate-950/55 p-4" onClick={onClose}>
      <section className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-slate-950 to-indigo-950 p-5 text-white"><div><p className="text-[10px] font-black uppercase tracking-[.18em] text-indigo-200">Tenant label template</p><h2 className="mt-1 text-lg font-black">Barcode Label Settings</h2><p className="mt-1 text-xs leading-5 text-indigo-100">Saved choices apply to future previews and barcode prints for this retailer. Barcode values never change.</p></div><button onClick={onClose} className="rounded-lg border border-white/20 px-2.5 py-1 text-sm font-bold text-white">×</button></header>
        <div className="grid gap-5 p-5 md:grid-cols-2"><div><h3 className="text-sm font-black text-slate-900">Fields to print</h3><p className="mt-1 text-xs text-slate-500">Choose up to 12. Barcode is always required.</p><div className="mt-3 grid gap-2">{LABEL_FIELD_OPTIONS.map(([field, label]) => <label key={field} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm ${fields.includes(field) ? "border-indigo-200 bg-indigo-50 text-indigo-950" : "border-slate-200 text-slate-600"}`}><input type="checkbox" checked={fields.includes(field)} disabled={field === "barcode"} onChange={() => toggleField(field)} className="h-4 w-4 accent-indigo-600" /><span className="font-semibold">{label}</span>{field === "barcode" && <span className="ml-auto text-[10px] font-black uppercase text-indigo-500">Required</span>}</label>)}</div></div><div><h3 className="text-sm font-black text-slate-900">Print order</h3><p className="mt-1 text-xs text-slate-500">Move selected fields to control their display order.</p><div className="mt-3 space-y-2">{fields.map((field, index) => <div key={field} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5"><span className="w-5 text-xs font-black text-slate-400">{index + 1}</span><span className="flex-1 text-sm font-bold text-slate-800">{labelName(field)}</span><button type="button" disabled={index === 0} onClick={() => move(index, -1)} className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs disabled:opacity-30">↑</button><button type="button" disabled={index === fields.length - 1} onClick={() => move(index, 1)} className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs disabled:opacity-30">↓</button></div>)}</div><button type="button" onClick={() => onChange(DEFAULT_LABEL_FIELDS)} className="mt-4 text-xs font-bold text-indigo-600 hover:underline">Restore current RMS default fields</button></div></div>
        {error && <p className="mx-5 rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{error}</p>}
        <footer className="flex justify-end gap-2 border-t border-slate-100 p-5"><button onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600">Cancel</button><button onClick={onSave} disabled={saving} className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-black text-white hover:bg-indigo-700 disabled:opacity-60">{saving ? "Saving…" : "Save label template"}</button></footer>
      </section>
    </div>, document.body,
  );
}

function DeleteConfirmModal({ barcode, productName, onConfirm, onCancel }) {
  if (!barcode) return null;
  return (
    <div style={{ position:"fixed", inset:0, zIndex:10000, background:"rgba(15,23,42,0.6)", backdropFilter:"blur(2px)", display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={onCancel}>
      <div style={{ background:"#fff", borderRadius:16, width:"100%", maxWidth:400, padding:"28px 28px 24px", boxShadow:"0 24px 64px rgba(0,0,0,0.2)", border:"1px solid #e2e8f0" }} onClick={e => e.stopPropagation()}>
        <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:16 }}>
          <div style={{ width:42, height:42, borderRadius:12, background:"#FEF2F2", border:"1px solid #FECACA", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
            <FaTrashAlt style={{ color:"#DC2626", fontSize:16 }} />
          </div>
          <div>
            <p style={{ fontWeight:700, fontSize:15, color:"#0f172a", margin:0 }}>Delete from Inventory?</p>
            <p style={{ fontSize:12, color:"#64748b", margin:"2px 0 0" }}>This cannot be undone</p>
          </div>
        </div>
        <div style={{ background:"#f8fafc", borderRadius:10, padding:"10px 14px", marginBottom:20, border:"1px solid #f1f5f9" }}>
          <p style={{ fontSize:14, fontWeight:600, color:"#1e293b", margin:0 }}>{productName}</p>
          <p style={{ fontSize:11, color:"#94a3b8", fontFamily:"monospace", margin:"3px 0 0" }}>{barcode}</p>
        </div>
        <div style={{ display:"flex", gap:10 }}>
          <button onClick={onCancel} style={{ flex:1, padding:"9px 0", borderRadius:10, border:"1px solid #e2e8f0", background:"#fff", fontSize:13, fontWeight:600, cursor:"pointer", color:"#374151" }}>Cancel</button>
          <button onClick={onConfirm} style={{ flex:1, padding:"9px 0", borderRadius:10, border:"none", background:"#DC2626", fontSize:13, fontWeight:700, cursor:"pointer", color:"#fff" }}>Delete</button>
        </div>
      </div>
    </div>
  );
}

// ── Product Detail Modal — now with Fix + Print Stickers ─────────────────────
function ProductDetailModal({ row, onClose, onSaved, setShowForm, setEditProduct, setSplitRow, onGenerateBarcode, labelTemplateFields }) {
  const [visible,    setVisible]    = useState(false);
  const [tab,        setTab]        = useState("details");
  const [printOpen,  setPrintOpen]  = useState(false);
  const [product,    setProduct]    = useState(null);  // full product from API
  const [loadingProd,setLoadingProd]= useState(false);
  const [history,     setHistory]     = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError,   setHistoryError]   = useState("");
  const [vendorBcHistory,        setVendorBcHistory]        = useState(null);
  const [vendorBcHistoryLoading, setVendorBcHistoryLoading] = useState(false);
  const [vendorBcHistoryError,   setVendorBcHistoryError]   = useState("");

  useEffect(() => {
    if (!row) return;
    const t = setTimeout(() => setVisible(true), 10);
    const h = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    document.body.style.overflow = "hidden";
    return () => { clearTimeout(t); window.removeEventListener("keydown", h); document.body.style.overflow = ""; };
  }, [row, onClose]);

  // Fetch full product record for QuickFillPanel + sticker data
  useEffect(() => {
    if (!row?.barcode) return;
    setLoadingProd(true);
    const token = getAdminToken();
    fetch(`${API}/inventory/diagnose/${encodeURIComponent(row.barcode)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(r => r.json())
      .then(data => {
        setProduct({
          product_name: row.product || row.barcode,
          barcode:      row.barcode,
          sku:          row.sku || "",
          division:     row.division || "",
          section:      row.section  || "",
          department:   row.department || "",
          hsn_code:     row.hsn_code || "",
          source:       row.source || "admin",
          vendor_name:  row.vendor_name || "",
          grn_no:       row.grn_no || "",
          has_variants: false,
          mrp:          row.rate || 0,
          selling_price:row.rate || 0,
          cost_price:   row.rate || 0,
          quantity:     row.qty  || 0,
        });
      })
      .catch(() => {
        setProduct({
          product_name: row.product || row.barcode,
          barcode:      row.barcode,
          sku:          row.sku || "",
          division:     row.division || "",
          section:      row.section  || "",
          department:   row.department || "",
          hsn_code:     row.hsn_code || "",
          source:       row.source || "admin",
          vendor_name:  row.vendor_name || "",
          grn_no:       row.grn_no || "",
          has_variants: false,
          quantity:     row.qty || 0,
        });
      })
      .finally(() => setLoadingProd(false));
  }, [row?.barcode]);

  useEffect(() => {
    if (!row?.barcode || tab !== "history" || history) return;
    setHistoryLoading(true);
    setHistoryError("");
    const token = getAdminToken();
    fetch(`${API}/api/products/change-log/${encodeURIComponent(row.barcode)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.detail || "Could not load price history.");
        setHistory(body);
      })
      .catch((e) => setHistoryError(e.message || "Could not load price history."))
      .finally(() => setHistoryLoading(false));
  }, [row?.barcode, tab, history]);

  useEffect(() => {
    if (!row?.barcode || tab !== "vendorBarcodes" || vendorBcHistory) return;
    setVendorBcHistoryLoading(true);
    setVendorBcHistoryError("");
    const token = getAdminToken();
    fetch(`${API}/grc/vendor-barcode-history/${encodeURIComponent(row.barcode)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.detail || "Could not load vendor barcode history.");
        setVendorBcHistory(body);
      })
      .catch((e) => setVendorBcHistoryError(e.message || "Could not load vendor barcode history."))
      .finally(() => setVendorBcHistoryLoading(false));
  }, [row?.barcode, tab, vendorBcHistory]);

  if (!row) return null;

  const { base, size, color } = parseVariantLabel(row.product || "");
  const bg         = color ? swatchBg(color) : null;
  const colorLabel = color ? colourLabel(color) : null;
  const qtyColor   = (row.qty||0) <= 0 ? "#EF4444" : (row.qty||0) <= 20 ? "#D97706" : "#059669";
  const rowValue   = (row.qty||0) * (row.rate||0);

  const isMissingFields =
    !row.division || !row.section || !row.department || !row.hsn_code || !row.sku;

  const needsBarcode = rowNeedsBarcode(row);

  const stickerItems = [{
    barcode:    row.barcode,
    name:       row.product || row.barcode,
    sku:        row.sku || "",
    design_no:  row.design_no || "",
    brand:      row.brand || "",
    rate:       row.rate || 0,
    mrp:        row.mrp  || 0,
    division:   row.division || "",
    section:    row.section || "",
    department: row.department || "",
    vendor_name: row.vendor_name || "",
    grn_date:   row.grn_date || "",
    size_label: size || "",
    color:      color || "",
  }];

  const TABS = [
    { key: "details", label: "Details" },
    ...(isMissingFields ? [{ key: "fix", label: `Fix Fields` }] : []),
    { key: "history", label: "Price History" },
    { key: "vendorBarcodes", label: "Vendor Barcodes" },
  ];

  const modal = (
    <>
      <div onClick={onClose} style={{ position:"fixed", inset:0, zIndex:99998, background:"rgba(10,14,22,0.65)", backdropFilter:"blur(8px)", transition:"opacity .22s ease", opacity: visible ? 1 : 0 }} />

      <div onClick={e => e.stopPropagation()} style={{
        position:"fixed", top:"50%", left:"50%",
        transform: visible ? "translate(-50%,-50%) scale(1)" : "translate(-50%,-48%) scale(0.96)",
        zIndex:99999,
        width:"calc(100vw - 40px)", maxWidth:780,
        maxHeight:"90vh",
        display:"flex", flexDirection:"column",
        borderRadius:20, background:"#fff",
        border:"1px solid #E8ECF4",
        boxShadow:"0 32px 80px rgba(10,14,22,0.28)",
        overflow:"hidden",
        transition:"transform .28s cubic-bezier(.16,1,.3,1), opacity .22s ease",
        opacity: visible ? 1 : 0,
      }}>

        {/* ── Header ── */}
        <div style={{ flexShrink:0, padding:"18px 22px 0", borderBottom:"1px solid #F1F5F9", background:"linear-gradient(135deg,#f8fafc 0%,#eef2ff 100%)" }}>
          <div style={{ display:"flex", alignItems:"flex-start", gap:12, marginBottom:14 }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontWeight:800, fontSize:17, color:"#0E1117", lineHeight:1.3, marginBottom:6, wordBreak:"break-word" }}>
                {base}
                {isMissingFields && (
                  <span style={{ marginLeft:8, padding:"2px 8px", borderRadius:20, background:"#FFFBEB", border:"1px solid #FDE68A", color:"#D97706", fontSize:10, fontWeight:700, verticalAlign:"middle" }}>
                    ⚠ Incomplete
                  </span>
                )}
              </div>
              <div style={{ display:"flex", flexWrap:"wrap", gap:6, alignItems:"center" }}>
                {row.sku && (
                  <span style={{ fontFamily:"monospace", fontSize:11, color:"#6366f1", background:"#EEEFFE", border:"1px solid #C5C8F8", borderRadius:6, padding:"2px 8px" }}>{row.sku}</span>
                )}
                <span style={{ fontFamily:"monospace", fontSize:11, color:"#4A5168", background:"#F1F5F9", border:"1px solid #E2E8F0", borderRadius:6, padding:"2px 8px" }}>{row.barcode}</span>
                <SourceBadge source={row.source} vendorName={row.vendor_name} grnNo={row.grn_no} />
                {(size || color) && (
                  <span style={{ display:"inline-flex", alignItems:"center", gap:5, padding:"3px 10px", borderRadius:6, background:"#f8fafc", border:"1px solid #e2e8f0", fontSize:12, color:"#475569" }}>
                    {size && <span style={{ fontWeight:700, color:"#6366f1" }}>{size}</span>}
                    {size && color && <span style={{ color:"#cbd5e1" }}>|</span>}
                    {color && <><span style={{ width:12, height:12, borderRadius:3, background:bg, border:"1px solid #e2e8f0", display:"inline-block" }} /><span>{colorLabel}</span></>}
                  </span>
                )}
              </div>
            </div>
            <button onClick={onClose} style={{ flexShrink:0, width:32, height:32, borderRadius:8, border:"1px solid #E8ECF4", background:"#fff", cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", fontSize:14, color:"#8C93AB" }}>
              <FaTimes />
            </button>
          </div>

          {/* Tabs */}
          <div style={{ display:"flex", alignItems:"flex-end" }}>
            {TABS.map(({ key, label }) => {
              const isActive = tab === key;
              const isFix    = key === "fix";
              return (
                <button key={key} onClick={() => setTab(key)} style={{
                  padding:"9px 20px", border:"none", cursor:"pointer",
                  fontSize:12, fontWeight:700, borderRadius:"8px 8px 0 0", transition:"all .15s",
                  background: isActive ? (isFix ? "#FFFBEB" : "#EEF2FF") : "transparent",
                  color:      isActive ? (isFix ? "#D97706" : "#6366F1") : "#94a3b8",
                  borderBottom: isActive ? `2px solid ${isFix ? "#D97706" : "#6366F1"}` : "2px solid transparent",
                  marginBottom: -1,
                }}>{label}</button>
              );
            })}
          </div>
        </div>

        {/* ── Body ── */}
        <div style={{ flex:1, overflowY:"auto", minHeight:0, padding:"20px 22px 24px" }}>

          {/* FIX TAB */}
          {tab === "fix" && (
            <div>
              {/* Missing fields warning */}
              <div style={{ marginBottom:16, padding:"14px 18px", borderRadius:12, background:"#FFFBEB", border:"1px solid #FDE68A", display:"flex", alignItems:"flex-start", gap:12 }}>
                <FaExclamationTriangle style={{ color:"#D97706", fontSize:18, flexShrink:0, marginTop:2 }} />
                <div>
                  <div style={{ fontSize:12, fontWeight:700, color:"#78350F", marginBottom:4 }}>
                    Missing: {[!row.division && "Division", !row.section && "Section", !row.department && "Department", !row.hsn_code && "HSN Code", !row.sku && "SKU"].filter(Boolean).join(", ")}
                  </div>
                  <div style={{ fontSize:12, color:"#92400E" }}>
                    Complete these fields so this item appears correctly in reports and filters.
                  </div>
                </div>
              </div>

              {/* GRN source note */}
              {row.source === "grn" && (
                <div style={{ marginBottom:14, padding:"10px 14px", borderRadius:10, background:"#F0F9FF", border:"1px solid #BAE6FD", fontSize:12, color:"#0369A1", fontWeight:600 }}>
                  📋 Auto-created from GRN {row.grn_no || ""} — complete classification below
                </div>
              )}

              {/* SPLIT into styles — fastest way when pattern/size differ per batch */}
              <button
                onClick={() => {
                  onClose();
                  setSplitRow(row);
                }}
                style={{
                  width:"100%", padding:"14px 18px", marginBottom:10,
                  borderRadius:14, border:"2px solid #6366f1", cursor:"pointer",
                  background:"#EEF2FF",
                  display:"flex", alignItems:"center", gap:10,
                  transition:"opacity .15s",
                }}>
                <span style={{ fontSize:20 }}>✂️</span>
                <div style={{ textAlign:"left" }}>
                  <div style={{ fontSize:13, fontWeight:800, color:"#4338CA" }}>Split into Styles (Fastest)</div>
                  <div style={{ fontSize:11, color:"#6366F1", marginTop:2 }}>
                    Plain / Polka Dots / Printed — define all styles in one screen
                  </div>
                </div>
              </button>

              {/* OR label */}
              <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:10 }}>
                <div style={{ flex:1, height:1, background:"#e2e8f0" }}/>
                <span style={{ fontSize:11, color:"#94a3b8", fontWeight:600 }}>OR — same pattern, just fix fields</span>
                <div style={{ flex:1, height:1, background:"#e2e8f0" }}/>
              </div>

              {/* Complete Product Details → opens InventoryProductForm */}
              <button
                onClick={() => {
                  onClose();
                  setEditProduct({
                    id:          row.id || row._id || "",
                    barcode:     row.barcode || "",
                    description: row.product || "",
                    rate:        row.rate || 0,
                    mrp:         row.mrp  || 0,
                    stockQty:    row.qty  || 0,
                    division:    row.division   || "",
                    department:  row.department || "",
                    section:     row.section    || "",
                    sku:         row.sku        || "",
                    product_type: row.product_type || "garment",
                    category1:   row.category1  || "",
                    category2:   row.category2  || "",
                    category3:   row.category3  || "",
                    category4:   row.category4  || "",
                    category5:   row.category5  || "",
                    category6:   row.category6  || "",
                    grn_date:    row.grn_date   || "",
                    has_variants: row.has_variants || false,
                    variants:    row.variants   || [],
                  });
                  setShowForm(true);
                }}
                style={{
                  width:"100%", padding:"14px 18px",
                  borderRadius:14, border:"none", cursor:"pointer",
                  background:"linear-gradient(135deg,#6366f1,#4f46e5)",
                  display:"flex", alignItems:"center", gap:10,
                  transition:"opacity .15s",
                }}
                onMouseEnter={e => e.currentTarget.style.opacity="0.9"}
                onMouseLeave={e => e.currentTarget.style.opacity="1"}
              >
                <FaEdit style={{ color:"#fff", fontSize:14 }} />
                <span style={{ fontSize:13, fontWeight:700, color:"#fff" }}>Complete Product Details</span>
                <span style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginLeft:"auto" }}>{row.product}</span>
              </button>
            </div>
          )}

          {/* HISTORY TAB */}
          {tab === "history" && (
            <div>
              <p style={{ fontSize:12, color:"#6B7280", margin:"0 0 14px" }}>
                MRP edits on this barcode, plus — if this barcode was created to replace an older, repriced one — that older barcode's own history too.
              </p>
              {historyLoading ? (
                <p style={{ fontSize:13, color:"#94A3B8", textAlign:"center", padding:"24px 0" }}>Loading…</p>
              ) : historyError ? (
                <p style={{ fontSize:13, color:"#DC2626", fontWeight:700, textAlign:"center", padding:"24px 0" }}>{historyError}</p>
              ) : !history || history.entries.length === 0 ? (
                <p style={{ fontSize:13, color:"#059669", fontWeight:700, textAlign:"center", padding:"24px 0" }}>No MRP changes or barcode replacements recorded for this item yet.</p>
              ) : (
                <>
                  {history.chain.length > 1 && (
                    <div style={{ marginBottom:14, padding:"10px 14px", borderRadius:10, background:"#EEF2FF", border:"1px solid #C7D2FE", fontSize:12, color:"#4338CA", fontWeight:600 }}>
                      Lineage: {history.chain.slice().reverse().join("  →  ")}
                    </div>
                  )}
                  <div style={{ borderRadius:12, border:"1px solid #E8ECF4", overflow:"hidden" }}>
                    <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                      <thead>
                        <tr style={{ background:"#F8FAFC", textAlign:"left" }}>
                          {["When", "Change", "Barcode", "Old MRP", "New MRP", "Changed by"].map((h) => (
                            <th key={h} style={{ padding:"8px 12px", fontWeight:700, color:"#64748B", textTransform:"uppercase", fontSize:10, letterSpacing:".04em" }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {history.entries.slice().reverse().map((e) => (
                          <tr key={e.id} style={{ borderTop:"1px solid #F1F5F9" }}>
                            <td style={{ padding:"8px 12px", color:"#475569" }}>{e.changed_at ? new Date(e.changed_at).toLocaleString("en-IN") : "—"}</td>
                            <td style={{ padding:"8px 12px" }}>
                              <span style={{
                                padding:"2px 8px", borderRadius:999, fontSize:10, fontWeight:700,
                                background: e.change_type === "barcode_replacement" ? "#FEF3C7" : "#DBEAFE",
                                color:      e.change_type === "barcode_replacement" ? "#92400E" : "#1E40AF",
                              }}>
                                {e.change_type === "barcode_replacement" ? "New barcode" : "MRP edit"}
                              </span>
                            </td>
                            <td style={{ padding:"8px 12px", fontFamily:"monospace", color:"#334155" }}>
                              {e.change_type === "barcode_replacement" ? `${e.old_barcode} → ${e.new_barcode}` : (e.barcode || "—")}
                            </td>
                            <td style={{ padding:"8px 12px", color:"#475569" }}>{e.old_mrp != null ? `₹${e.old_mrp}` : "—"}</td>
                            <td style={{ padding:"8px 12px", color:"#475569", fontWeight:700 }}>{e.new_mrp != null ? `₹${e.new_mrp}` : "—"}</td>
                            <td style={{ padding:"8px 12px", color:"#475569" }}>{e.changed_by || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* VENDOR BARCODES TAB */}
          {tab === "vendorBarcodes" && (
            <div>
              <p style={{ fontSize:12, color:"#6B7280", margin:"0 0 14px" }}>
                Every GRC this barcode has ever appeared in, with the vendor barcode that GRC actually received —
                a GRC is never overwritten, so a later vendor (or the same vendor under a new barcode) shows up
                here as its own row, not lost just because the catalogue only remembers the first one.
              </p>
              {vendorBcHistoryLoading ? (
                <p style={{ fontSize:13, color:"#94A3B8", textAlign:"center", padding:"24px 0" }}>Loading…</p>
              ) : vendorBcHistoryError ? (
                <p style={{ fontSize:13, color:"#DC2626", fontWeight:700, textAlign:"center", padding:"24px 0" }}>{vendorBcHistoryError}</p>
              ) : !vendorBcHistory || vendorBcHistory.entries.length === 0 ? (
                <p style={{ fontSize:13, color:"#059669", fontWeight:700, textAlign:"center", padding:"24px 0" }}>No GRC receipts found for this barcode.</p>
              ) : (
                <>
                  {vendorBcHistory.distinct_vendor_barcodes.length > 1 && (
                    <div style={{ marginBottom:14, padding:"10px 14px", borderRadius:10, background:"#FEF3C7", border:"1px solid #FDE68A", fontSize:12, color:"#92400E", fontWeight:600 }}>
                      {vendorBcHistory.distinct_vendor_barcodes.length} different vendor barcodes seen for this item: {vendorBcHistory.distinct_vendor_barcodes.join(", ")}
                    </div>
                  )}
                  <div style={{ borderRadius:12, border:"1px solid #E8ECF4", overflow:"hidden" }}>
                    <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                      <thead>
                        <tr style={{ background:"#F8FAFC", textAlign:"left" }}>
                          {["Received", "GRC No.", "Vendor", "Vendor Barcode", "PO No.", "Qty", "Status"].map((h) => (
                            <th key={h} style={{ padding:"8px 12px", fontWeight:700, color:"#64748B", textTransform:"uppercase", fontSize:10, letterSpacing:".04em" }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {vendorBcHistory.entries.map((e, i) => (
                          <tr key={`${e.grc_no}-${i}`} style={{ borderTop:"1px solid #F1F5F9" }}>
                            <td style={{ padding:"8px 12px", color:"#475569" }}>{e.received_at ? new Date(e.received_at).toLocaleDateString("en-IN") : "—"}</td>
                            <td style={{ padding:"8px 12px", fontFamily:"monospace", color:"#334155" }}>{e.grc_no || "—"}</td>
                            <td style={{ padding:"8px 12px", color:"#475569" }}>{e.vendor_name || "—"}</td>
                            <td style={{ padding:"8px 12px", fontFamily:"monospace", fontWeight:700, color:"#334155" }}>{e.vendor_barcode}</td>
                            <td style={{ padding:"8px 12px", fontFamily:"monospace", color:"#475569" }}>{e.po_no || "—"}</td>
                            <td style={{ padding:"8px 12px", color:"#475569" }}>{e.accepted_qty}</td>
                            <td style={{ padding:"8px 12px", color:"#475569" }}>{e.status || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* DETAILS TAB */}
          {tab === "details" && (
            <>
              {/* GRN / Vendor strip */}
              {row.source === "grn" && (
                <div style={{ display:"flex", alignItems:"center", gap:10, padding:"12px 16px", background:"#FFFBEB", borderRadius:10, border:"1px solid #FDE68A", marginBottom:18 }}>
                  <FaClipboardList style={{ color:"#D97706", fontSize:18, flexShrink:0 }} />
                  <div>
                    <div style={{ fontSize:10, color:"#92400E", fontWeight:700, textTransform:"uppercase", letterSpacing:"0.5px" }}>Added via GRN Inward</div>
                    <div style={{ fontSize:14, fontWeight:700, color:"#78350F", marginTop:1 }}>{row.grn_no || "—"}{row.vendor_name ? ` · ${row.vendor_name}` : ""}</div>
                  </div>
                </div>
              )}
              {(row.source === "vendor" || row.source === "data_hub_import") && row.vendor_name && (
                <div style={{ display:"flex", alignItems:"center", gap:10, padding:"12px 16px", background:"#F0FDF4", borderRadius:10, border:"1px solid #BBF7D0", marginBottom:18 }}>
                  <FaUserTie style={{ color:"#16A34A", fontSize:18, flexShrink:0 }} />
                  <div>
                    <div style={{ fontSize:10, color:"#86EFAC", fontWeight:700, textTransform:"uppercase", letterSpacing:"0.5px" }}>{row.source === "data_hub_import" ? "Imported supplier reference · Unlinked" : "Supplied by Vendor"}</div>
                    <div style={{ fontSize:14, fontWeight:700, color:"#15803D", marginTop:1 }}>{row.vendor_name}</div>
                  </div>
                </div>
              )}

              {/* Barcode-needed strip (garment purchased from vendor, no scannable code yet) */}
              {needsBarcode && (
                <div style={{ display:"flex", alignItems:"center", gap:10, padding:"12px 16px", background:"#FEF3C7", borderRadius:10, border:"1px solid #FDE68A", marginBottom:18 }}>
                  <FaTag style={{ color:"#D97706", fontSize:16, flexShrink:0 }} />
                  <div style={{ flex:1 }}>
                    <div style={{ fontSize:10, color:"#92400E", fontWeight:700, textTransform:"uppercase", letterSpacing:"0.5px" }}>No scannable barcode</div>
                    <div style={{ fontSize:12, fontWeight:600, color:"#78350F", marginTop:1 }}>Generate a barcode before printing stickers / selling.</div>
                  </div>
                  {(row.id || row._id) ? (
                    <button
                      onClick={() => { onGenerateBarcode(row); }}
                      style={{ padding:"7px 14px", borderRadius:8, border:"none", background:"#D97706", color:"#fff", fontSize:12, fontWeight:700, cursor:"pointer", whiteSpace:"nowrap" }}>
                      Generate
                    </button>
                  ) : (
                    <button
                      onClick={() => { onClose(); setSplitRow(row); }}
                      style={{ padding:"7px 14px", borderRadius:8, border:"1px solid #D97706", background:"#fff", color:"#D97706", fontSize:12, fontWeight:700, cursor:"pointer", whiteSpace:"nowrap" }}>
                      Split first
                    </button>
                  )}
                </div>
              )}

              {/* Classification */}
              <div style={{ fontSize:10, fontWeight:700, color:"#94a3b8", textTransform:"uppercase", letterSpacing:"0.8px", marginBottom:10 }}>Classification</div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8, marginBottom:18 }}>
                {[
                  { label:"Division",   value:row.division },
                  { label:"Section",    value:row.section  },
                  { label:"Department", value:row.department },
                ].map(({ label, value }) => (
                  <div key={label} style={{ background: value ? "#F8FAFC" : "#FFF7ED", borderRadius:10, padding:"10px 14px", border: value ? "1px solid #F1F5F9" : "1px solid #FED7AA" }}>
                    <div style={{ fontSize:9, color:"#94a3b8", marginBottom:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>{label}</div>
                    <div style={{ fontSize:13, fontWeight:700, color: value ? "#1e293b" : "#D97706" }}>{value || "—"}</div>
                  </div>
                ))}
              </div>

              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr 1fr", gap:8, marginBottom:18 }}>
                {[
                  { label:"HSN Code", value:row.hsn_code },
                  { label:"GST Rate", value: row.gst_rate > 0 ? `${row.gst_rate}%` : "", warn: !(row.gst_rate > 0) },
                  { label:"SKU",      value:row.sku, mono:true },
                  { label:"Source",   value:row.source || "admin" },
                ].map(({ label, value, mono, warn }) => (
                  <div key={label} style={{ background: warn ? "#FFF7ED" : "#F8FAFC", borderRadius:10, padding:"10px 14px", border: warn ? "1px solid #FED7AA" : "1px solid #F1F5F9" }}>
                    <div style={{ fontSize:9, color:"#94a3b8", marginBottom:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>{label}</div>
                    <div style={{ fontSize:13, fontWeight:700, color: value ? "#1e293b" : warn ? "#D97706" : "#cbd5e1", fontFamily: mono ? "monospace" : "inherit" }}>{value || (warn ? "0% — missing" : "—")}</div>
                  </div>
                ))}
              </div>

              {/* Stock & Pricing */}
              <div style={{ fontSize:10, fontWeight:700, color:"#94a3b8", textTransform:"uppercase", letterSpacing:"0.8px", marginBottom:10 }}>Stock & Pricing</div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8 }}>
                <div style={{ background:"#f8fafc", borderRadius:10, padding:"16px 12px", textAlign:"center", border:"1px solid #f1f5f9" }}>
                  <div style={{ fontSize:28, fontWeight:800, color:qtyColor, lineHeight:1.1 }}>{(row.qty||0).toLocaleString()}</div>
                  <div style={{ fontSize:10, color:"#94a3b8", marginTop:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>Qty in Stock</div>
                </div>
                <div style={{ background:"#f8fafc", borderRadius:10, padding:"16px 12px", textAlign:"center", border:"1px solid #f1f5f9" }}>
                  <div style={{ fontSize: row.rate > 0 ? 20 : 26, fontWeight:800, color:"#d97706", lineHeight:1.1 }}>
                    {row.rate > 0 ? `₹${row.rate.toLocaleString("en-IN", {minimumFractionDigits:2})}` : "—"}
                  </div>
                  <div style={{ fontSize:10, color:"#94a3b8", marginTop:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>Rate</div>
                </div>
                <div style={{ background: rowValue > 0 ? "#eef2ff" : "#f8fafc", borderRadius:10, padding:"16px 12px", textAlign:"center", border: rowValue > 0 ? "1px solid #c7d2fe" : "1px solid #f1f5f9" }}>
                  <div style={{ fontSize: rowValue > 0 ? 18 : 26, fontWeight:800, color: rowValue > 0 ? "#6366f1" : "#cbd5e1", lineHeight:1.1 }}>
                    {rowValue > 0 ? `₹${rowValue.toLocaleString("en-IN", {minimumFractionDigits:2})}` : "—"}
                  </div>
                  <div style={{ fontSize:10, color:"#94a3b8", marginTop:4, fontWeight:600, textTransform:"uppercase", letterSpacing:"0.4px" }}>Stock Value</div>
                </div>
              </div>

              {row.status && (
                <div style={{ marginTop:14 }}>
                  <StatusBadge status={row.status} />
                </div>
              )}
            </>
          )}
        </div>

        {/* ── Footer ── */}
        <div style={{ flexShrink:0, padding:"12px 22px", borderTop:"1px solid #f1f5f9", display:"flex", justifyContent:"space-between", alignItems:"center", background:"#fafafa" }}>
          <div style={{ display:"flex", gap:8 }}>
            {isMissingFields && tab !== "fix" && (
              <button
                onClick={() => setTab("fix")}
                style={{ padding:"7px 16px", borderRadius:8, border:"1px solid #FDE68A", background:"#FFFBEB", fontSize:12, fontWeight:700, cursor:"pointer", color:"#D97706", display:"flex", alignItems:"center", gap:6 }}
              >
                <FaEdit size={11} /> Fix Fields
              </button>
            )}
            <button
              onClick={() => setPrintOpen(true)}
              style={{ padding:"7px 16px", borderRadius:8, border:"1px solid #FDE68A", background:"#FEF3C7", fontSize:12, fontWeight:700, cursor:"pointer", color:"#D97706", display:"flex", alignItems:"center", gap:6 }}
            >
              🏷️ Prepare labels
            </button>
          </div>
          <button onClick={onClose} style={{ padding:"8px 22px", borderRadius:8, border:"1px solid #e2e8f0", background:"#fff", fontSize:13, fontWeight:600, cursor:"pointer", color:"#374151" }}>
            Close
          </button>
        </div>
      </div>

      {/* Sticker Print Modal */}
      {printOpen && (
        <BarcodeStickerPrint
          items={stickerItems}
          onClose={() => setPrintOpen(false)}
          storeName=""
          templateFields={labelTemplateFields}
        />
      )}
    </>
  );

  return ReactDOM.createPortal(modal, document.body);
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════════
export default function InventoryCurrentStockList() {
  const [division,     setDivision]     = useState("");
  const [section,      setSection]      = useState("");
  const [department,   setDepartment]   = useState("");
  const [search,       setSearch]       = useState("");
  const [searchQuery,  setSearchQuery]  = useState("");
  const [cameraScanOpen, setCameraScanOpen] = useState(false);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [vendorFilter, setVendorFilter] = useState("");
  const [needsFixOnly, setNeedsFixOnly] = useState(false);
  // "Updated" tracks the Product Master's own last-save timestamp -- the
  // field that actually moves when someone uses "Fix Fields"/"Split Row"
  // on a GRN-auto-created product, as opposed to "Created" which stays
  // pinned to the original GRN receipt date.
  const [updatedFrom, setUpdatedFrom] = useState("");
  const [updatedTo,   setUpdatedTo]   = useState("");
  const [selectedRow,  setSelectedRow]  = useState(null);
  const [showForm,     setShowForm]     = useState(false);
  const [splitRow,     setSplitRow]     = useState(null);
  const [editProduct,  setEditProduct]  = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting,     setDeleting]     = useState(false);
  const [genBarcodeFor,setGenBarcodeFor]= useState(null); // barcode string currently generating
  const [showImport,   setShowImport]   = useState(false);
  const [showStockIntake, setShowStockIntake] = useState(false);
  const [editingBarcode, setEditingBarcode] = useState(null); // barcode string currently loading for edit

  const [divisions,   setDivisions]   = useState([]);
  const [sections,    setSections]    = useState([]);
  const [departments, setDepartments] = useState([]);
  const [sectionMap,  setSectionMap]  = useState({});
  const [deptMap,     setDeptMap]     = useState({});
  const [metaLoading, setMetaLoading] = useState(true);

  const [data,    setData]    = useState([]);
  const [loading, setLoading] = useState(false);
  // Defaults to today — leaving this untouched means this screen behaves
  // exactly as it always has (live /current-stock). Picking any earlier
  // date switches it to /inventory/stock-as-on, which reconstructs that
  // date's quantities from today's stock plus every movement logged
  // since. Nothing about the original behavior changes unless this is
  // actually changed.
  const todayYmd = () => new Date().toISOString().slice(0, 10);
  const [asOnDate, setAsOnDate] = useState(todayYmd());
  const [exportingHistorical, setExportingHistorical] = useState(false);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [summary, setSummary] = useState({ in_stock:0, low_stock:0, out_of_stock:0, quantity:0, value:0 });
  const [serverSourceCounts, setServerSourceCounts] = useState({ all:0, admin:0, vendor:0, grn:0, data_hub_import:0 });
  const [needsFixCount, setNeedsFixCount] = useState(0);
  const [serverVendorNames, setServerVendorNames] = useState([]);
  const [error,   setError]   = useState(null);
  const [labelTemplateFields, setLabelTemplateFields] = useState(DEFAULT_LABEL_FIELDS);
  const [labelSettingsOpen, setLabelSettingsOpen] = useState(false);
  const [labelSettingsSaving, setLabelSettingsSaving] = useState(false);
  const [labelSettingsError, setLabelSettingsError] = useState("");

  useEffect(() => {
    const loadLabelTemplate = async () => {
      try {
        const response = await fetch(`${API}/inventory/barcode-label-settings`, { headers: { Authorization: `Bearer ${getAdminToken()}` } });
        const payload = await response.json().catch(() => ({}));
        if (response.ok && Array.isArray(payload.fields) && payload.fields.length) setLabelTemplateFields(payload.fields);
      } catch {
        // The default label is still usable if the template endpoint is unavailable.
      }
    };
    loadLabelTemplate();
  }, []);

  const saveLabelTemplate = async () => {
    try {
      setLabelSettingsSaving(true);
      setLabelSettingsError("");
      const response = await fetch(`${API}/inventory/barcode-label-settings`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${getAdminToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ fields: labelTemplateFields }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.detail || "Could not save the label template.");
      setLabelTemplateFields(payload.template?.fields || labelTemplateFields);
      setLabelSettingsOpen(false);
    } catch (saveError) {
      setLabelSettingsError(saveError.message);
    } finally {
      setLabelSettingsSaving(false);
    }
  };

  useEffect(() => {
    const fetchMeta = async () => {
      setMetaLoading(true);
      try {
        const token = getAdminToken();
        // Reads the real catalog (GET /inventory/filter-tree), not the
        // separate manually-curated product_mapping settings table — that
        // table is never auto-populated when a product is actually added,
        // so a tenant that never touched that settings screen would see
        // every Division/Section/Department dropdown come back empty even
        // though their products genuinely have those fields filled in.
        const res = await fetch(`${API}/inventory/filter-tree`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) throw new Error();
        const json = await res.json();
        const mapping = json.data || {};
        const divSet = new Set();
        const secMap = {};
        const deptMapLocal = {};
        for (const [d, sectionsForDivision] of Object.entries(mapping)) {
          divSet.add(d);
          secMap[d] = new Set(Object.keys(sectionsForDivision || {}));
          for (const [sectionName, depts] of Object.entries(sectionsForDivision || {})) {
            if (!deptMapLocal[sectionName]) deptMapLocal[sectionName] = new Set();
            for (const dept of depts || []) deptMapLocal[sectionName].add(dept);
          }
        }
        setDivisions([...divSet].sort());
        setSectionMap(Object.fromEntries(Object.entries(secMap).map(([k,v])=>[k,[...v].sort()])));
        setDeptMap(Object.fromEntries(Object.entries(deptMapLocal).map(([k,v])=>[k,[...v].sort()])));
      } catch { setError("Could not load filter options."); }
      finally { setMetaLoading(false); }
    };
    fetchMeta();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSearchQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => { setPage(1); }, [division, section, department, searchQuery, sourceFilter, vendorFilter, needsFixOnly, updatedFrom, updatedTo, asOnDate]);

  useEffect(() => { setSections(division && sectionMap[division] ? sectionMap[division] : []); setSection(""); setDepartment(""); }, [division, sectionMap]);
  useEffect(() => { setDepartments(section && deptMap[section] ? deptMap[section] : []); setDepartment(""); }, [section, deptMap]);

  const isHistorical = asOnDate !== todayYmd();

  const fetchData = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (division)   params.append("division",   division);
      if (section)    params.append("section",    section);
      if (department) params.append("department", department);
      if (searchQuery) params.append("search", searchQuery);
      params.append("page", String(page));
      params.append("page_size", "100");

      const token = getAdminToken();
      let url;
      if (isHistorical) {
        // Source filter (Admin/Vendor/GRN) doesn't apply to the
        // reconstructed historical view — it's not tracked per-movement,
        // only on the live record — so it's intentionally left off here.
        params.append("as_on_date", asOnDate);
        url = `${API}/inventory/stock-as-on?${params.toString()}`;
      } else {
        if (sourceFilter !== "all") params.append("source", sourceFilter);
        if (vendorFilter) params.append("vendor", vendorFilter);
        if (needsFixOnly) params.append("needs_fix", "true");
        if (updatedFrom) params.append("updated_from", updatedFrom);
        if (updatedTo)   params.append("updated_to",   updatedTo);
        url = `${API}/inventory/current-stock?${params.toString()}`;
      }
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error();
      const json = await res.json();
      setData((json.data || []).map(r => ({ ...r, /* unchanged */ })));
      setPages(json.pages || 1);
      setTotalCount(json.count || 0);
      setSummary(json.summary || { in_stock:0, low_stock:0, out_of_stock:0, quantity:0, value:0 });
      setServerSourceCounts(json.source_counts || {});
      setServerVendorNames(json.vendor_names || []);
      setNeedsFixCount(json.needs_fix_count || 0);
    } catch { setError("Could not load stock data."); }
    finally { setLoading(false); }
  }, [division, section, department, searchQuery, sourceFilter, vendorFilter, needsFixOnly, updatedFrom, updatedTo, page, isHistorical, asOnDate]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Exports the FULL reconstructed stock for asOnDate, not just the
  // current page — loops the same endpoint at its max page_size (250)
  // across every page, since this is a deliberate, infrequent action
  // (not the live table render) where a few extra round trips are fine.
  const exportHistoricalExcel = async () => {
    setExportingHistorical(true);
    try {
      const token = getAdminToken();
      const all = [];
      let currentPage = 1;
      let totalPages = 1;
      do {
        const params = new URLSearchParams();
        if (division) params.append("division", division);
        if (section) params.append("section", section);
        if (department) params.append("department", department);
        if (searchQuery) params.append("search", searchQuery);
        params.append("as_on_date", asOnDate);
        params.append("page", String(currentPage));
        params.append("page_size", "250");
        const res = await fetch(`${API}/inventory/stock-as-on?${params.toString()}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) throw new Error("Export failed.");
        const json = await res.json();
        all.push(...(json.data || []));
        totalPages = json.pages || 1;
        currentPage += 1;
      } while (currentPage <= totalPages);

      const XLSX = await import("xlsx");
      const rows = all.map(r => ({
        Barcode: r.barcode, SKU: r.sku, Product: r.product,
        Division: r.division, Section: r.section, Department: r.department,
        Quantity: r.qty, Rate: r.rate, Value: Math.max(0, r.qty) * r.rate,
        Status: r.status?.label || "",
      }));
      const sheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, "Stock as on");
      XLSX.writeFile(workbook, `stock-as-on-${asOnDate}.xlsx`);
    } catch {
      alert("❌ Could not export. Please try again.");
    } finally {
      setExportingHistorical(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const token = getAdminToken();
      const res = await fetch(`${API}/inventory/delete/${encodeURIComponent(deleteTarget.barcode)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) { const err = await res.json().catch(()=>({})); alert(`❌ Delete failed: ${err.detail || res.status}`); return; }
      setDeleteTarget(null);
      fetchData();
    } catch { alert("❌ Network error."); }
    finally { setDeleting(false); }
  };

  // ── Smart edit routing: incomplete rows → Split; complete rows → full form ──
  // const handleEdit = (row) => {
  //   const isMissing =
  //     !row.division || !row.section || !row.department || !row.hsn_code || !row.sku;
  //   if (isMissing) {
  //     setSplitRow(row);
  //   } else {
  //     setEditProduct({
  //       id:           row.id || row._id || "",
  //       barcode:      row.barcode || "",
  //       description:  row.product || "",
  //       rate:         row.rate || 0,
  //       mrp:          row.mrp  || 0,
  //       stockQty:     row.qty  || 0,
  //       division:     row.division   || "",
  //       department:   row.department || "",
  //       section:      row.section    || "",
  //       sku:          row.sku        || "",
  //       product_type: row.product_type || "garment",
  //       hsn_code:     row.hsn_code    || "",
  //       category1:    row.category1   || "",
  //       category2:    row.category2   || "",
  //       category3:    row.category3   || "",
  //       category4:    row.category4   || "",
  //       category5:    row.category5   || "",
  //       category6:    row.category6   || "",
  //       has_variants: row.has_variants || false,
  //       variants:     row.variants     || [],
  //     });
  //     setShowForm(true);
  //   }
  // };
    const handleEdit = async (row) => {
  setEditingBarcode(row.barcode);
  try {
    setError(null);

    const token = getAdminToken();

    if (!token) {
      throw new Error("Session expired. Please log in again.");
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    let res;
    try {
      res = await fetch(
        `${API}/inventory/products/barcode/${encodeURIComponent(row.barcode)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        }
      );
    } catch (fetchErr) {
      if (fetchErr.name === "AbortError") {
        throw new Error("The server is taking too long to respond. Please try again in a moment.");
      }
      throw new Error("Could not reach the server. Check your connection and try again.");
    } finally {
      clearTimeout(timeoutId);
    }

    const json = await res.json().catch(() => ({}));

    if (res.status === 401) {
      throw new Error("Session expired. Please log in again.");
    }

    if (!res.ok) {
      throw new Error(json.detail || "Could not load product details.");
    }

    const product = json.data;

    setEditProduct({
      ...product,

      // Convert backend field names into InventoryProductForm field names
      id: product.id,
      description: product.product_name || "",
      rate: product.cost_price || 0,
      stockQty: product.stockQty ?? product.quantity ?? 0,

      category1: product.category1 || "",
      category2: product.category2 || "",
      category3: product.category3 || "",
      category4: product.category4 || "",
      category5: product.category5 || "",
      category6: product.category6 || "",

      product_type: product.product_type || "garment",
      has_variants: Boolean(product.has_variants),
      variants: product.variants || [],
    });

    setShowForm(true);
  } catch (error) {
    setError(error.message || "Could not open product.");
  } finally {
    setEditingBarcode(null);
  }
};

  // ── Reprice: open Add Product pre-filled from this row, with its OWN
  // barcode already carried into "Replaces Barcode" -- the point of this
  // button is that nobody has to remember/retype the old barcode by hand
  // when repricing; starting from the item itself is what makes it
  // automatic. Deliberately NOT edit mode (no `id` passed through), since
  // a reprice is a genuinely NEW barcode/catalogue entry, not an edit of
  // the old one -- same distinction the backend's audit trail depends on.
  const handleReprice = async (row) => {
    setEditingBarcode(row.barcode);
    try {
      setError(null);
      const token = getAdminToken();
      if (!token) throw new Error("Session expired. Please log in again.");
      const res = await fetch(`${API}/inventory/products/barcode/${encodeURIComponent(row.barcode)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.detail || "Could not load product details.");
      const product = json.data;

      setEditProduct({
        ...product,
        id: undefined,
        barcode: "",
        replaces_barcode: product.barcode,
        description: product.product_name || "",
        rate: product.cost_price || 0,
        stockQty: 0,
        category1: product.category1 || "",
        category2: product.category2 || "",
        category3: product.category3 || "",
        category4: product.category4 || "",
        category5: product.category5 || "",
        category6: product.category6 || "",
        product_type: product.product_type || "garment",
        has_variants: Boolean(product.has_variants),
        // Each variant keeps its own size/colour/stock/cost but starts
        // with no barcode of its own -- clicking the master "Auto-generate"
        // button already cascades a fresh barcode to every variant whose
        // barcode is empty (see handleParentBarcodeChange), and
        // replaces_barcode carries the OLD variant barcode through so the
        // backend logs that specific variant's replacement too, same as
        // the master barcode's own replaces_barcode field.
        variants: (product.variants || []).map(v => ({ ...v, barcode: "", stock: 0, replaces_barcode: v.barcode || "" })),
      });
      setShowForm(true);
    } catch (error) {
      setError(error.message || "Could not start reprice.");
    } finally {
      setEditingBarcode(null);
    }
  };

  // ── Generate barcode for a garment row (needs a real product_id) ──
  const handleGenerateBarcode = async (row) => {
    const pid = row.id || row._id;
    if (!pid) {
      // No product_collection record (pure GRN blob) — must split into real products first.
      setSelectedRow(null);
      setSplitRow(row);
      return;
    }
    setGenBarcodeFor(row.barcode);
    try {
      const res  = await callGenerateBarcode(pid);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(`❌ Barcode generation failed: ${data.detail || res.status}`);
        return;
      }
      alert(`✅ ${data.message || "Barcodes generated."}\nMaster: ${data.barcode || "—"}`);
      setSelectedRow(null);
      fetchData();
    } catch {
      alert("❌ Network error while generating barcode.");
    } finally {
      setGenBarcodeFor(null);
    }
  };

  const vendorNames = serverVendorNames;

  const sourceCounts = { ...serverSourceCounts, imported: serverSourceCounts.data_hub_import || 0 };

  const filtered = React.useMemo(() => {
    let rows = data;
    return rows;
  }, [data]);

  // Group by style (design_no) — purely a display transform over rows the
  // server already returns; design_no has been set on new GRN-created
  // products since the walk-in/vendor-blind style-matching fix, so repeat
  // purchases of the same style (any size/colour, any vendor) now share one.
  // A row with no design_no, or a design_no only one row has, renders
  // exactly as it always has — this never changes default behaviour, it
  // only adds an optional banner over rows that already share a style.
  const [groupByStyle, setGroupByStyle] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [collapsedGroups, setCollapsedGroups] = React.useState(() => new Set());
  const toggleGroupCollapsed = (designNo) => setCollapsedGroups(prev => {
    const next = new Set(prev);
    next.has(designNo) ? next.delete(designNo) : next.add(designNo);
    return next;
  });

  const visibleRows = React.useMemo(() => {
    if (!groupByStyle) return filtered;
    const groups = new Map();
    const order = [];
    for (const row of filtered) {
      const key = (row.design_no || "").trim();
      if (!key) { order.push({ __single: row }); continue; }
      if (!groups.has(key)) { groups.set(key, []); order.push({ __groupKey: key }); }
      groups.get(key).push(row);
    }
    const out = [];
    for (const entry of order) {
      if (entry.__single) { out.push(entry.__single); continue; }
      const members = groups.get(entry.__groupKey);
      if (members.length < 2) { out.push(...members); continue; } // lone member — nothing to group
      const totalQty   = members.reduce((s, r) => s + (r.qty || 0), 0);
      const totalValue = members.reduce((s, r) => s + (r.qty || 0) * (r.rate || 0), 0);
      const collapsed = collapsedGroups.has(entry.__groupKey);
      out.push({ __isGroupHeader: true, design_no: entry.__groupKey, count: members.length, totalQty, totalValue, collapsed });
      if (!collapsed) out.push(...members);
    }
    return out;
  }, [filtered, groupByStyle, collapsedGroups]);

  const inStock    = summary.in_stock || 0;
  const lowStock   = summary.low_stock || 0;
  const outStock   = summary.out_of_stock || 0;
  const totalValue = summary.value || 0;
  const activeFilterCount = [division, section, department, search, updatedFrom, updatedTo].filter(Boolean).length;

  const tabStyle = (key, activeColor) => ({
    padding:"6px 14px", fontSize:12, fontWeight:700, borderRadius:8,
    cursor:"pointer", border:"none", transition:"all .15s",
    background: sourceFilter === key ? activeColor : "#F1F5F9",
    color:      sourceFilter === key ? "#fff"       : "#64748B",
  });

  return (
    <>
      {cameraScanOpen && <BarcodeScanModal
        title="Scan barcode to search stock"
        onDetected={(code) => { setSearch(code); setCameraScanOpen(false); }}
        onClose={() => setCameraScanOpen(false)}
      />}
      <ProductDetailModal
        row={selectedRow}
        onClose={() => setSelectedRow(null)}
        onSaved={fetchData}
        setShowForm={setShowForm}
        setEditProduct={setEditProduct}
        setSplitRow={setSplitRow}
        onGenerateBarcode={handleGenerateBarcode}
        labelTemplateFields={labelTemplateFields}
      />
      {labelSettingsOpen && <BarcodeLabelSettingsModal fields={labelTemplateFields} saving={labelSettingsSaving} error={labelSettingsError} onChange={setLabelTemplateFields} onSave={saveLabelTemplate} onClose={() => { setLabelSettingsError(""); setLabelSettingsOpen(false); }} />}
      <DeleteConfirmModal
        barcode={deleteTarget?.barcode}
        productName={deleteTarget?.product}
        onConfirm={handleDeleteConfirm}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />

      <div className="h-full min-h-0 overflow-hidden px-3 sm:px-4 lg:px-6 py-4 flex flex-col gap-4">

        {/* Header */}
        <div className="flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-600 rounded-xl"><FaBoxes className="text-white text-lg" /></div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-tight">Central Stock List</h1>
              <p className="text-xs text-slate-500">{totalCount} items · Central Inventory (HQ){isHistorical ? ` · Stock as on ${asOnDate}` : ""}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600" title="Reconstructs stock as it stood on this date from today's quantities plus every logged movement since — pick today to go back to the live view.">
              Stock as on
              <input type="date" max={todayYmd()} value={asOnDate} onChange={(e) => setAsOnDate(e.target.value || todayYmd())}
                className="border-0 bg-transparent text-xs font-bold text-indigo-700 outline-none" />
            </label>
            {isHistorical && (
              <button onClick={exportHistoricalExcel} disabled={exportingHistorical}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-bold transition-colors disabled:opacity-50">
                <FaDownload className="text-xs" /> {exportingHistorical ? "Exporting…" : "Export Excel"}
              </button>
            )}
            <button onClick={fetchData} disabled={loading}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-600 text-sm font-medium transition-colors disabled:opacity-50">
              <FaSyncAlt className={loading ? "animate-spin" : ""} /> Refresh
            </button>
            <button onClick={() => setLabelSettingsOpen(true)}
              className="flex items-center gap-2 px-3 py-2 rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 text-violet-700 text-sm font-bold transition-colors">
              <FaSlidersH className="text-xs" /> Label Settings
            </button>
            <button onClick={() => setShowImport(true)}
              className="flex items-center gap-2 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-sm font-bold transition-colors">
              <FaFileImport className="text-xs" /> Bulk Import
            </button>
            <button onClick={() => setShowStockIntake(true)}
              className="flex items-center gap-2 px-3 py-2 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-700 text-sm font-bold transition-colors">
              <FaFileImport className="text-xs" /> Add Stock to Store
            </button>
            <button onClick={() => { setEditProduct(null); setShowForm(true); }}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold transition-colors shadow-sm">
              <FaPlus className="text-xs" /> Add Product
            </button>
          </div>
        </div>

        {showImport && (
          <InventoryBulkImport
            onClose={() => setShowImport(false)}
            onImported={fetchData}
          />
        )}

        {showStockIntake && (
          <InventoryStockIntake
            onClose={() => setShowStockIntake(false)}
            onImported={fetchData}
          />
        )}

        {error && (
          <div className="shrink-0 px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
            <span className="font-semibold">Error:</span> {error}
          </div>
        )}

        {/* KPI pills */}
        <div className="flex gap-2 flex-wrap shrink-0">
          {[
            { label:"In Stock",     count:inStock,  cls:"bg-emerald-50 text-emerald-700 border-emerald-200" },
            { label:"Low Stock",    count:lowStock, cls:"bg-amber-50 text-amber-700 border-amber-200" },
            { label:"Out of Stock", count:outStock, cls:"bg-rose-50 text-rose-700 border-rose-200" },
          ].map(p => (
            <span key={p.label} className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold ${p.cls}`}>
              <span className="text-base font-bold tabular-nums">{p.count}</span> {p.label}
            </span>
          ))}
          <div style={{ marginLeft:"auto", display:"flex", alignItems:"center", gap:4, padding:"4px 12px", borderRadius:24, background:"#EEF2FF", border:"1px solid #C7D2FE", fontSize:12, fontWeight:700, color:"#4F46E5" }}>
            <FaWarehouse style={{ fontSize:11 }} />
            Stock Value: ₹{totalValue.toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}
          </div>
        </div>

        {/* Source tabs — not shown for a historical "stock as on" view:
            source (Admin/Vendor/GRN) is tracked on the live record only,
            not per past movement, so it has no meaning for a reconstructed
            date. */}
        {isHistorical && (
          <div className="shrink-0 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-bold text-indigo-800">
            Showing stock reconstructed as on {asOnDate}. Source/vendor filters don't apply to a historical view — pick today's date to use them again.
          </div>
        )}
        {!isHistorical && (
        <div className="flex gap-2 shrink-0 flex-wrap items-center">
          <span style={{ fontSize:11, color:"#94A3B8", fontWeight:700 }}>SOURCE</span>
          <button onClick={() => { setSourceFilter("all"); setVendorFilter(""); }}    style={tabStyle("all",    "#6366F1")}>All ({sourceCounts.all})</button>
          <button onClick={() => { setSourceFilter("admin"); setVendorFilter(""); }}  style={tabStyle("admin",  "#6366F1")}>Admin ({sourceCounts.admin})</button>
          <button onClick={() => { setSourceFilter("vendor"); }}                      style={tabStyle("vendor", "#059669")}>🏪 Vendor ({sourceCounts.vendor})</button>
          <button onClick={() => { setSourceFilter("grn"); setVendorFilter(""); }}    style={tabStyle("grn",    "#D97706")}>📋 GRN Inward ({sourceCounts.grn})</button>
          {sourceCounts.imported > 0 && <button onClick={() => { setSourceFilter("data_hub_import"); }} style={tabStyle("data_hub_import", "#2563EB")}>Imported ({sourceCounts.imported})</button>}
          <button
            onClick={() => setNeedsFixOnly(v => !v)}
            title="Products missing division, section, department, HSN code or SKU — most often left behind by a GRN auto-created product that's never been edited since."
            style={{
              display:"inline-flex", alignItems:"center", gap:5, padding:"6px 12px", borderRadius:24,
              fontSize:12, fontWeight:700, border:"1px solid #FDE68A", cursor:"pointer", marginLeft:8,
              background: needsFixOnly ? "#D97706" : "#FFFBEB",
              color:      needsFixOnly ? "#fff"    : "#D97706",
            }}>
            ⚠ Needs Fix ({needsFixCount})
          </button>
          {(sourceFilter === "vendor" || sourceFilter === "data_hub_import") && vendorNames.length > 0 && (
            <>
              <span style={{ fontSize:11, color:"#94A3B8", fontWeight:700, marginLeft:8 }}>VENDOR</span>
              <div style={{ position:"relative", display:"flex", alignItems:"center" }}>
                <FaUserTie style={{ position:"absolute", left:10, color:"#059669", fontSize:11, pointerEvents:"none" }} />
                <select value={vendorFilter} onChange={e => setVendorFilter(e.target.value)}
                  style={{ paddingLeft:28, paddingRight:28, paddingTop:6, paddingBottom:6, fontSize:12, fontWeight:700, borderRadius:8, border:"1px solid #A7F3D0", background:vendorFilter?"#ECFDF5":"#F0FDF4", color:vendorFilter?"#059669":"#6B7280", cursor:"pointer", appearance:"none", outline:"none" }}>
                  <option value="">All Vendors</option>
                  {vendorNames.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <FaChevronDown style={{ position:"absolute", right:10, color:"#94A3B8", fontSize:10, pointerEvents:"none" }} />
              </div>
              {vendorFilter && <button onClick={() => setVendorFilter("")} style={{ fontSize:11, color:"#94A3B8", background:"none", border:"none", cursor:"pointer", fontWeight:700 }}>✕ Clear</button>}
            </>
          )}
        </div>
        )}

        {/* Filters — collapsible, so the table below gets the room back
            once Division/Section/Department/Search/Last Updated aren't
            actively being changed. Active filters still apply while
            collapsed; the toggle only hides/shows the controls. */}
        <div className="bg-white rounded-2xl shadow-sm shrink-0 border border-slate-200">
          <button
            onClick={() => setFiltersOpen(v => !v)}
            className="w-full flex items-center justify-between gap-2 px-4 py-2.5 text-left"
            style={{ background: "transparent", border: "none", cursor: "pointer" }}
          >
            <span className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 uppercase tracking-wide">
              <FaFilter className="text-slate-400 text-xs" /> Filters
              {activeFilterCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
                  {activeFilterCount}
                </span>
              )}
            </span>
            <FaChevronDown className={`text-slate-400 text-xs transition-transform ${filtersOpen ? "rotate-180" : ""}`} />
          </button>
          {filtersOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3 sm:p-4 pt-0 border-t border-slate-100">
              <FilterSelect icon={<FaLayerGroup className="text-slate-500 text-xs" />} label="Division"   value={division}   onChange={setDivision}   options={divisions}   disabled={metaLoading} placeholder={metaLoading?"Loading…":"All Divisions"} />
              <FilterSelect icon={<FaFilter className="text-slate-500 text-xs" />}    label="Section"    value={section}    onChange={setSection}    options={sections}    disabled={!division||sections.length===0} placeholder={division&&sections.length===0?"No sections":"All Sections"} />
              <FilterSelect icon={<FaBuilding className="text-slate-500 text-xs" />}  label="Department" value={department} onChange={setDepartment} options={departments} disabled={!section||departments.length===0} placeholder={section&&departments.length===0?"No departments":"All Departments"} />
              <div className="sm:col-span-2 lg:col-span-1">
                <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide">Search</label>
                <div className="flex items-center gap-2 bg-slate-50 rounded-xl px-3 border border-slate-200 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 transition-all">
                  <FaSearch className="text-slate-400 shrink-0 text-xs" />
                  <input type="text" placeholder="Barcode / SKU / Product / Vendor / GRN"
                    className="bg-transparent outline-none py-2 w-full min-w-0 text-sm"
                    value={search} onChange={e => setSearch(e.target.value)} />
                  {search && <button onClick={() => setSearch("")} className="text-slate-400 hover:text-slate-600 text-xs">✕</button>}
                  <button type="button" onClick={() => setCameraScanOpen(true)} aria-label="Scan barcode with camera" title="Scan barcode with camera" className="shrink-0 rounded-md p-1.5 text-indigo-600 hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-indigo-600"><FaCamera /></button>
                </div>
              </div>
              <div className="sm:col-span-2 lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide" title="Filters by when the product was last saved in Product Master — moves every time a GRN-created product is edited via Fix Fields/Split Row, not just when it was first received.">
                  Last Updated (From / To)
                </label>
                <div className="flex items-center gap-2">
                  <input type="date" value={updatedFrom} onChange={e => setUpdatedFrom(e.target.value)}
                    className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-200 text-sm w-full outline-none focus:border-indigo-400" />
                  <span className="text-slate-400 text-xs">to</span>
                  <input type="date" value={updatedTo} onChange={e => setUpdatedTo(e.target.value)}
                    className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-200 text-sm w-full outline-none focus:border-indigo-400" />
                  {(updatedFrom || updatedTo) && (
                    <button onClick={() => { setUpdatedFrom(""); setUpdatedTo(""); }} className="text-slate-400 hover:text-slate-600 text-xs shrink-0">✕</button>
                  )}
                </div>
              </div>
              <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-end">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={groupByStyle} onChange={e => setGroupByStyle(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-600" />
                  Group by style (same design, different size/colour)
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Table */}
        <div className="bg-white rounded-2xl shadow-sm flex-1 min-h-0 overflow-hidden border border-slate-200">
          <div className="h-full overflow-auto">
            <table className="w-full text-sm min-w-[1320px]">
              <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  {[
                    { col:"Barcode", align:"left" }, { col:"SKU", align:"left" },
                    { col:"Product", align:"left" }, { col:"Added By", align:"left" },
                    { col:"Division", align:"left" }, { col:"Section", align:"left" },
                    { col:"Dept", align:"left" }, { col:"Variant", align:"left" },
                    { col:"Qty", align:"right" }, { col:"Rate", align:"right" },
                    { col:"MRP", align:"right" },
                    { col:"Value", align:"right" }, { col:"Status", align:"left" },
                    { col:"Actions", align:"right" },
                  ].map(({ col, align }) => (
                    <th key={col} className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wider whitespace-nowrap" style={{ textAlign:align }}>{col}</th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={14} className="p-10 text-center">
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <FaSyncAlt className="animate-spin text-xl text-indigo-400" />
                      <span className="text-sm">Loading stock data…</span>
                    </div>
                  </td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={14} className="p-10 text-center">
                    <div className="flex flex-col items-center gap-2 text-slate-400">
                      <FaBoxes className="text-3xl opacity-30" />
                      <span className="text-sm">No stock found</span>
                    </div>
                  </td></tr>
                ) : visibleRows.map((row, i) => {
                  if (row.__isGroupHeader) {
                    return (
                      <tr key={`grp-${row.design_no}`} className="bg-indigo-50/60 hover:bg-indigo-50 cursor-pointer" onClick={() => toggleGroupCollapsed(row.design_no)}>
                        <td colSpan={14} className="px-3 py-2.5">
                          <div className="flex items-center gap-2 text-xs font-bold text-indigo-700">
                            <FaChevronDown style={{ fontSize:10, transform: row.collapsed ? "rotate(-90deg)" : "none", transition:"transform .15s" }} />
                            <FaLayerGroup style={{ fontSize:11 }} />
                            <span>Style {row.design_no}</span>
                            <span className="font-medium text-indigo-500">· {row.count} variants · {row.totalQty} qty · ₹{row.totalValue.toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  const { base, size, color } = parseVariantLabel(row.product || "");
                  const hasVariant = size || color;
                  const rowValue   = (row.qty||0) * (row.rate||0);
                  const isMissing  = !row.division || !row.section || !row.department || !row.hsn_code || !row.sku;
                  const needsBc    = rowNeedsBarcode(row);
                  const hasProductId = !!(row.id || row._id);
                  const generating = genBarcodeFor === row.barcode;
                  const rowBg      = row.source === "grn" ? "hover:bg-amber-50/40" : "hover:bg-indigo-50/40";

                  return (
                    <tr key={row.barcode || i} className={`transition-colors ${rowBg}`}>
                      <td className="px-3 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">{row.barcode}</td>
                      <td className="px-3 py-3 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">{row.sku || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3 min-w-[180px] max-w-[260px]">
                        <span className="font-medium text-slate-800 leading-snug">{base}</span>
                        {isMissing && <span className="ml-1.5 text-[9px] font-bold text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full">⚠ Fix</span>}
                        {row.source === "grn" && row.grn_no && (
                          <p className="font-mono text-[10px] text-amber-600 mt-0.5">{row.grn_no}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <SourceBadge source={row.source} vendorName={row.vendor_name} grnNo={row.grn_no} />
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-slate-600 text-xs">{row.division   || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3 whitespace-nowrap text-slate-600 text-xs">{row.section    || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3 whitespace-nowrap text-slate-600 text-xs">{row.department || <span className="text-slate-300">—</span>}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {hasVariant ? <VariantBadge size={size} color={color} /> : <span className="text-slate-300 text-xs">—</span>}
                      </td>
                      <td className="px-3 py-3 text-right font-bold whitespace-nowrap tabular-nums"
                        style={{ color:(row.qty||0)<=0?"#EF4444":(row.qty||0)<=20?"#D97706":"#0F172A" }}>
                        {(row.qty||0).toLocaleString()}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-500 text-xs whitespace-nowrap tabular-nums">
                        {row.rate > 0 ? `₹${row.rate.toLocaleString("en-IN",{minimumFractionDigits:2})}` : <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-500 text-xs whitespace-nowrap tabular-nums">
                        {row.mrp > 0 ? `₹${row.mrp.toLocaleString("en-IN",{minimumFractionDigits:2})}` : <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-3 py-3 text-right text-xs font-semibold whitespace-nowrap tabular-nums" style={{ color:rowValue>0?"#6366F1":"#CBD5E1" }}>
                        {rowValue > 0 ? `₹${rowValue.toLocaleString("en-IN",{minimumFractionDigits:2})}` : "—"}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap"><StatusBadge status={row.status} /></td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button"
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-all"
                            onClick={() => setSelectedRow(row)}>
                            View
                          </button>

                          <button type="button"
                            className="px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-600 text-xs font-semibold hover:bg-indigo-100 transition-all disabled:opacity-50 disabled:cursor-wait"
                            onClick={() => handleEdit(row)}
                            disabled={editingBarcode === row.barcode}
                            title={isMissing ? "Fix / split into styles" : "Edit product"}>
                            {editingBarcode === row.barcode
                              ? <span className="inline-block h-[11px] w-[11px] animate-spin rounded-full border-2 border-indigo-300 border-t-indigo-600" />
                              : <FaEdit style={{ fontSize:11 }} />}
                          </button>

                          {needsBc && (
                            <button type="button"
                              disabled={generating}
                              className="px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-600 text-xs font-semibold hover:bg-amber-100 transition-all disabled:opacity-50 inline-flex items-center gap-1"
                              onClick={() => handleGenerateBarcode(row)}
                              title={hasProductId ? "Generate barcode (garment)" : "Split into styles first, then barcodes are generated"}>
                              {generating
                                ? <FaSyncAlt className="animate-spin" style={{ fontSize:11 }} />
                                : <FaTag style={{ fontSize:11 }} />}
                            </button>
                          )}

                          <button type="button"
                            className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-600 text-xs font-semibold hover:bg-emerald-100 transition-all disabled:opacity-50 disabled:cursor-wait"
                            onClick={() => handleReprice(row)}
                            disabled={editingBarcode === row.barcode}
                            title="Reprice — create a new barcode for this item, auto-linked back to this one">
                            {editingBarcode === row.barcode
                              ? <span className="inline-block h-[11px] w-[11px] animate-spin rounded-full border-2 border-emerald-300 border-t-emerald-600" />
                              : <FaTags style={{ fontSize:11 }} />}
                          </button>

                          <button type="button"
                            className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-600 text-xs font-semibold hover:bg-rose-100 transition-all"
                            onClick={() => setDeleteTarget({ barcode: row.barcode, product: row.product })}
                            title="Remove from inventory">
                            <FaTrashAlt style={{ fontSize:11 }} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              {filtered.length > 0 && (
                <tfoot className="border-t-2 border-slate-200 bg-slate-50 sticky bottom-0">
                  <tr>
                    <td colSpan={8} className="px-3 py-3 text-xs font-bold text-slate-500 uppercase tracking-wider">
                      {totalCount} items
                      {vendorFilter && <span style={{ marginLeft:8, color:"#059669" }}>· {vendorFilter}</span>}
                      {sourceFilter === "grn" && <span style={{ marginLeft:8, color:"#D97706" }}>· GRN Inward</span>}
                    </td>
                    <td className="px-3 py-3 text-right text-xs font-bold text-slate-700 tabular-nums">
                      {(summary.quantity || 0).toLocaleString()}
                    </td>
                    <td />
                    <td className="px-3 py-3 text-right text-xs font-bold text-indigo-700 tabular-nums">
                      ₹{totalValue.toLocaleString("en-IN",{minimumFractionDigits:2})}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
        {pages > 1 && (
          <div className="shrink-0 flex items-center justify-center gap-3 text-sm text-slate-600">
            <button type="button" disabled={loading || page <= 1} onClick={() => setPage(v => v - 1)} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40">Previous</button>
            <span>Page <b>{page}</b> of <b>{pages}</b></span>
            <button type="button" disabled={loading || page >= pages} onClick={() => setPage(v => v + 1)} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40">Next</button>
          </div>
        )}
      </div>

      {/* ── Split Product Modal ── */}
      {splitRow && (
        <SplitProductModal
          row={splitRow}
          onClose={() => setSplitRow(null)}
          onDone={fetchData}
        />
      )}

      {/* ── Inventory Product Form (Add / Edit) ── */}
      {showForm && (
        <div className="fixed inset-0 z-[9999] overflow-y-auto bg-slate-50">
          <InventoryProductForm
            initialData={editProduct}
            onSave={() => {
              setShowForm(false);
              setEditProduct(null);
              fetchData();
            }}
            onCancel={() => {
              setShowForm(false);
              setEditProduct(null);
            }}
          />
        </div>
      )}
    </>
  );
}

function FilterSelect({ label, icon, value, onChange, options, disabled, placeholder }) {
  return (
    <div className="min-w-0">
      <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide">{label}</label>
      <div className={`relative flex items-center gap-2 rounded-xl px-3 border transition-all ${disabled?"bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed":"bg-slate-50 border-slate-200 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100"}`}>
        {icon}
        <select className="bg-transparent outline-none py-2 w-full text-sm min-w-0 appearance-none pr-6"
          value={value} onChange={e => onChange(e.target.value)} disabled={disabled}>
          <option value="">{placeholder || `All ${label}s`}</option>
          {(options||[]).map(o => <option key={o} value={o}>{o}</option>)}
        </select>
        <FaChevronDown className="absolute right-3 text-slate-400 text-xs pointer-events-none" />
      </div>
    </div>
  );
}
