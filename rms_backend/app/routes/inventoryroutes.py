
from fastapi import APIRouter, Query, HTTPException, Depends
from fastapi.responses import JSONResponse
from typing import Optional, Dict, Any, List
from datetime import datetime, timezone, timedelta
from bson import ObjectId
import asyncio
from ..db import product_collection, inventory_collection, grn_collection, vendors_collection, reorder_rules_collection, stock_adjustments_collection, damage_return_collection, store_stock_collection, barcode_label_settings_collection, citimart_stock_snapshot_collection, sales_collection, inventory_current_stock_cache_collection, inventory_current_stock_meta_collection
from .deps import get_hq_tenant, get_any_tenant, require_staff_tab
from ..product_identity import identity_fields, stock_identity

router = APIRouter(prefix="/inventory", tags=["Inventory Management"])

DEFAULT_BARCODE_LABEL_FIELDS = [
    "store_name", "barcode", "product_name", "design_no", "aging",
    "brand", "category", "mrp", "size",
]
BARCODE_LABEL_FIELDS = {
    "store_name", "barcode", "barcode_number", "product_name", "design_no",
    "aging", "brand", "vendor", "division", "section", "department",
    "category", "mrp", "size", "color",
}


def _grn_date_for(grn_date_map: dict, bc: str, design_no_date_map: dict | None = None, design_no: str = "") -> str:
    """GRN items used to be posted against a PRODUCT's base barcode (e.g.
    "R5832568") while inventory_collection/current-stock rows are keyed by
    the full variant barcode -- older variant barcodes were literally
    "{base}-{size}-{color}" text, so stripping everything after the first
    "-" recovered the base and found the GRN date. New variant barcodes are
    short, independent, random codes (not derived from the base barcode at
    all -- see generate_tenant_barcode in utils.py, used after the
    "BASE-SIZE-COLOR" scheme turned out to be unscannable on 38mm thermal
    labels), so that split no longer has anything to recover for NEW
    variants. Falling back to design_no instead -- a GRN item and the
    variant row it created always share the same design_no regardless of
    barcode scheme -- covers both old and new variants without caring which
    barcode format a given row happens to use."""
    if bc in grn_date_map:
        return grn_date_map[bc]
    base = bc.split("-", 1)[0]
    if base != bc and base in grn_date_map:
        return grn_date_map[base]
    if design_no_date_map and design_no:
        return design_no_date_map.get(design_no, "")
    return ""


def _label_template(document: dict | None) -> dict:
    fields = document.get("fields") if document else None
    if not isinstance(fields, list):
        fields = list(DEFAULT_BARCODE_LABEL_FIELDS)
    fields = [field for field in fields if field in BARCODE_LABEL_FIELDS]
    if "barcode" not in fields:
        fields.insert(0, "barcode")
    return {
        "fields": fields,
        "label_size": "38x38",
        "updated_at": (document.get("updated_at") if document.get("updated_at").tzinfo else document.get("updated_at").replace(tzinfo=timezone.utc)).isoformat() if document and isinstance(document.get("updated_at"), datetime) else None,
    }


@router.get("/barcode-label-settings")
async def get_barcode_label_settings(ctx: dict = Depends(get_hq_tenant)):
    """Return the HQ-managed print template for this tenant only."""
    document = await barcode_label_settings_collection.find_one({"tenant_id": ctx["tenant_id"]})
    return _label_template(document)


@router.put("/barcode-label-settings")
async def save_barcode_label_settings(payload: dict, ctx: dict = Depends(get_hq_tenant)):
    raw_fields = payload.get("fields")
    if not isinstance(raw_fields, list):
        raise HTTPException(status_code=400, detail="fields must be a list.")
    fields = []
    for field in raw_fields:
        if field in BARCODE_LABEL_FIELDS and field not in fields:
            fields.append(field)
    if "barcode" not in fields:
        fields.insert(0, "barcode")
    if len(fields) > 12:
        raise HTTPException(status_code=400, detail="Choose no more than 12 sticker fields.")
    now = datetime.utcnow()
    await barcode_label_settings_collection.update_one(
        {"tenant_id": ctx["tenant_id"]},
        {"$set": {"fields": fields, "label_size": "38x38", "updated_at": now, "updated_by": ctx.get("admin_id", "")}},
        upsert=True,
    )
    return {"message": "Barcode label template saved for this tenant.", "template": _label_template({"fields": fields, "updated_at": now})}


# ─────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────

def stock_status(qty: float):
    if qty <= 0:
        return {"label": "Out of Stock", "cls": "bg-rose-100 text-rose-700"}
    elif qty <= 20:
        return {"label": "Low Stock",    "cls": "bg-amber-100 text-amber-800"}
    else:
        return {"label": "In Stock",     "cls": "bg-emerald-100 text-emerald-800"}


def active_store_id(ctx: dict) -> Optional[str]:
    """Return the stock location for store users and a single-store owner.

    HQ users continue to work with central inventory. A Store Owner is stored
    as an HQ-scoped account for administration, but has a primary `store_id`;
    operational inventory actions must use that store's stock collection.
    """
    if ctx.get("scope") in ("store", "branch"):
        return ctx.get("store_id") or None
    if ctx.get("department") == "Store Owner":
        return ctx.get("store_id") or None
    return None


def resolve_source(p: dict) -> str:
    """
    Priority:
      1. Explicit source field: "grn", "vendor", "admin"
      2. created_by == "GRN" → "grn"
      3. created_by == "VENDOR" → "vendor"
      4. vendor_id present → "vendor"
      5. Default → "admin"
    """
    source = (p.get("source") or "").lower()
    if source in ("grn", "vendor", "admin"):
        return source
    if (p.get("created_by") or "").upper() == "GRN":
        return "grn"
    if (p.get("created_by") or "").upper() == "VENDOR":
        return "vendor"
    if p.get("vendor_id"):
        return "vendor"
    return "admin"


async def build_vendor_name_map(tenant_id: str) -> dict:
    name_map: dict = {}
    async for v in vendors_collection.find(
        {"tenant_id": tenant_id},
        {"_id": 1, "vendor_id": 1, "name": 1, "business_name": 1, "contact_name": 1},
    ):
        vid = str(v.get("vendor_id") or v["_id"])
        name = (
            v.get("business_name")
            or v.get("name")
            or v.get("contact_name")
            or vid
        )
        name_map[vid] = name
    return name_map


def get_vendor_name(p: dict, name_map: dict) -> str:
    stored = (p.get("vendor_name") or "").strip()
    if stored:
        return stored
    vid = str(p.get("vendor_id") or "")
    if vid:
        return name_map.get(vid, vid)
    return ""


async def build_product_master(tenant_id: str) -> dict:
    """
    Reads product_collection → barcode lookup dict, scoped to tenant_id.
    Includes source (grn/vendor/admin), vendor_name, grn_no.
    """
    vendor_name_map = await build_vendor_name_map(tenant_id)

    # Projected to only the fields actually read below (smaller documents
    # over the wire), and a large batch_size — on a big catalog (Citimart's
    # 34k+ products) the dominant cost wasn't data volume or the per-row
    # Python work, it was round-trip count: Motor's default batch size meant
    # dozens of separate network round-trips to Atlas. One big batch cut this
    # from ~10s to ~1.7s in testing.
    projection = {field: 1 for field in (
        "has_variants", "barcode", "product_name", "sku", "design_no", "category1",
        "brand", "category2", "division", "section", "department", "hsn_code",
        "gst_rate", "source", "created_by", "vendor_id", "vendor_name", "quantity",
        "cost_price", "mrp", "grn_no", "variants", "createdAt", "created_at", "updatedAt",
    )}
    master = {}
    cursor = product_collection.find({"tenant_id": tenant_id}, projection).batch_size(10000)
    async for p in cursor:
        source    = resolve_source(p)
        vname     = get_vendor_name(p, vendor_name_map)
        vendor_id = str(p.get("vendor_id") or "")
        grn_no    = p.get("grn_no", "")
        product_id = str(p.get("_id", ""))
        # Field name is inconsistent across the code paths that create a
        # product doc -- GRN's own auto-create uses snake_case "created_at",
        # Add Product/the Fix-Fields save path uses camelCase "createdAt".
        # Check both rather than silently treating a GRN-created product as
        # having no creation date at all.
        created_raw = p.get("createdAt") or p.get("created_at")
        updated_raw = p.get("updatedAt")
        created_date = str(created_raw)[:10] if created_raw else ""
        updated_date = str(updated_raw)[:10] if updated_raw else ""

        if not p.get("has_variants"):
            bc = (p.get("barcode") or "").strip()
            if bc:
                master[bc] = {
                    "product_id":  product_id,
                    "product":     p.get("product_name", ""),
                    "sku":         p.get("sku", ""),
                    "design_no":   p.get("design_no") or p.get("category1", ""),
                    "brand":       p.get("brand") or p.get("category2", ""),
                    "division":    p.get("division", ""),
                    "section":     p.get("section", ""),
                    "department":  p.get("department", ""),
                    "hsn_code":    p.get("hsn_code", ""),
                    "gst_rate":    float(p.get("gst_rate", 0) or 0),
                    "source":      source,
                    "initial_qty": float(p.get("quantity", 0) or 0),
                    "cost_price":  float(p.get("cost_price", 0) or 0),
                    "mrp":         float(p.get("mrp", 0) or 0),
                    "vendor_id":   vendor_id,
                    "vendor_name": vname,
                    "grn_no":      grn_no,
                    "created_date": created_date,
                    "updated_date": updated_date,
                }
        else:
            base_name = p.get("product_name", "")
            for v in p.get("variants", []):
                bc = (v.get("barcode") or "").strip()
                if not bc:
                    continue
                parts = [base_name]
                # Garments sized by letter (S/M/L/XL) store it in size_label;
                # garments sized by numeric measurement (e.g. a skirt/pant's
                # waist -- 28, 30, 32) store it in "measurement" instead (see
                # inventory_product_routes.py's own product-label builder,
                # which already checks both). This file only checked
                # size_label, so any numeric-measurement variant's size
                # silently dropped out of "product" here -- no size badge on
                # its detail page, and no size on its printed barcode label.
                if v.get("size_label"):  parts.append(v["size_label"])
                if v.get("measurement"): parts.append(v["measurement"])
                if v.get("color"):      parts.append(v["color"])
                master[bc] = {
                    "product_id":  product_id,
                    "product":     " | ".join(parts),
                    "sku":         v.get("sku", ""),
                    "design_no":   p.get("design_no") or p.get("category1", ""),
                    "brand":       p.get("brand") or p.get("category2", ""),
                    "division":    p.get("division", ""),
                    "section":     p.get("section", ""),
                    "department":  p.get("department", ""),
                    "hsn_code":    p.get("hsn_code", ""),
                    "gst_rate":    float(p.get("gst_rate", 0) or 0),
                    "source":      source,
                    "initial_qty": float(v.get("stock", 0) or 0),
                    "cost_price":  float(v.get("cost_price", 0) or 0),
                    "mrp":         float(p.get("mrp", 0) or 0),
                    "vendor_id":   vendor_id,
                    "vendor_name": vname,
                    "grn_no":      grn_no,
                    "created_date": created_date,
                    "updated_date": updated_date,
                }
    return master


# ─────────────────────────────────────────────
# GET /inventory/filter-tree
# ─────────────────────────────────────────────

@router.get("/filter-tree")
async def get_inventory_filter_tree(ctx: dict = Depends(get_any_tenant)):
    """Division -> section -> [departments], built directly from what's
    actually on products in this tenant's catalog.

    Every Division/Section/Department dropdown across Inventory used to
    read /api/product-mapping/grouped instead — a SEPARATE, manually
    curated taxonomy table that is never auto-populated when a product is
    actually added (only product_mapping_routes.py's own settings screen
    writes to it). A tenant that never set that screen up has real
    products with real division/section/department values, but every
    filter dropdown in the app shows nothing, because they were reading
    the wrong source of truth. This reads the real catalog instead, so
    the dropdowns always match reality regardless of whether that
    separate settings screen was ever touched.

    Gated by get_any_tenant, not get_hq_tenant: this is read-only,
    tenant-wide reference data (the catalog's own division/section/
    department structure), not an HQ-only operation — a store-scoped
    login (e.g. a store's own Stock Ledger/Adjustment/Store Stock
    screens) needs these same filter options and was getting a flat 403
    from this endpoint before, leaving every Division/Section/Department
    dropdown empty for any store-scoped admin.
    """
    tree: dict = {}
    cursor = product_collection.find(
        {"tenant_id": ctx["tenant_id"]},
        {"division": 1, "section": 1, "department": 1},
    ).batch_size(10000)
    async for p in cursor:
        division = (p.get("division") or "").strip()
        section = (p.get("section") or "").strip()
        department = (p.get("department") or "").strip()
        if not division:
            continue
        sections = tree.setdefault(division, {})
        if not section:
            continue
        departments = sections.setdefault(section, set())
        if department:
            departments.add(department)

    return {"data": {
        division: {section: sorted(departments) for section, departments in sections.items()}
        for division, sections in tree.items()
    }}


# ─────────────────────────────────────────────
# GET /inventory/stock-as-on
# ─────────────────────────────────────────────

@router.get("/stock-as-on")
async def get_stock_as_on(
    as_on_date: str = Query(..., description="YYYY-MM-DD — reconstructs stock as it stood at the end of this date"),
    division:   Optional[str] = Query(None),
    section:    Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    search:     Optional[str] = Query(None),
    page:       int           = Query(1, ge=1),
    page_size:  int           = Query(100, ge=25, le=250),
    ctx:        dict          = Depends(get_hq_tenant),
):
    """Reconstructs historical stock by working backwards from today's
    live quantity: current_qty minus the net effect of every logged
    movement (GRN in, GRN reversal, POS sale/return, manual adjustment)
    dated AFTER as_on_date. Nothing is snapshotted or pre-computed —
    this is purely additive, read-only math over data that's already
    being written exactly as it is today; it changes nothing about how
    /current-stock or any other existing report behaves.

    Accuracy note: this is only as good as the ledger's coverage. Any
    stock-moving event that happened outside GRN/adjustments/POS (e.g. a
    direct database edit) won't be reversed out and the reconstructed
    figure would be off by that amount.
    """
    tenant_id = ctx["tenant_id"]
    product_master = await build_product_master(tenant_id)

    stock_map: Dict[str, dict] = {}
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = {
                "stockQty":    float(doc.get("stockQty", 0)),
                "rate":        float(doc.get("rate", 0)),
                "description": doc.get("description", ""),
                "division":    doc.get("division", ""),
                "section":     doc.get("section", ""),
                "department":  doc.get("department", ""),
            }

    # Only movements AFTER as_on_date are ever used below (net_after only
    # adds rows where r["date"] > as_on_date) -- passing as_on_date as the
    # lower bound means this stops replaying the tenant's entire lifetime
    # ledger on every call.
    ledger_rows = await _collect_ledger_rows(tenant_id, None, ctx, product_master, since=as_on_date)
    net_after: Dict[str, float] = {}
    for r in ledger_rows:
        if r["date"] > as_on_date:
            net_after[r["barcode"]] = net_after.get(r["barcode"], 0.0) + (r["in_qty"] - r["out_qty"])

    all_barcodes = set(product_master.keys()) | set(stock_map.keys()) | set(net_after.keys())

    rows = []
    for bc in all_barcodes:
        pm  = product_master.get(bc, {})
        stk = stock_map.get(bc, {})
        current_qty = stk["stockQty"] if bc in stock_map else pm.get("initial_qty", 0)
        rate = stk["rate"] if stk.get("rate", 0) > 0 else pm.get("cost_price", 0)
        qty = round(current_qty - net_after.get(bc, 0.0), 3)

        rows.append({
            "id":         pm.get("product_id", ""),
            "barcode":    bc,
            "sku":        pm.get("sku", ""),
            "design_no":  pm.get("design_no", ""),
            "brand":      pm.get("brand", ""),
            "product":    pm.get("product") or stk.get("description") or bc,
            "division":   pm.get("division") or stk.get("division", ""),
            "section":    pm.get("section")  or stk.get("section",  ""),
            "department": pm.get("department") or stk.get("department", ""),
            "hsn_code":   pm.get("hsn_code", ""),
            "gst_rate":   pm.get("gst_rate", 0),
            "mrp":        pm.get("mrp", 0),
            "qty":        qty,
            "rate":       rate,
            "status":     stock_status(qty),
        })

    if division:
        rows = [r for r in rows if r["division"] == division]
    if section:
        rows = [r for r in rows if r["section"] == section]
    if department:
        rows = [r for r in rows if r["department"] == department]
    if search:
        s = search.strip().lower()
        rows = [
            r for r in rows
            if s in r["product"].lower() or s in r["sku"].lower() or s in r["barcode"].lower()
        ]

    rows.sort(key=lambda r: r["product"].lower())

    total = len(rows)
    summary = {
        "in_stock":     sum(1 for r in rows if r["status"]["label"] == "In Stock"),
        "low_stock":    sum(1 for r in rows if r["status"]["label"] == "Low Stock"),
        "out_of_stock": sum(1 for r in rows if r["status"]["label"] == "Out of Stock"),
        "quantity":     sum(r["qty"] for r in rows),
        "value":        sum(r["qty"] * r["rate"] for r in rows if r["qty"] > 0),
    }
    start = (page - 1) * page_size
    return JSONResponse({
        "status": "success", "count": total, "data": rows[start:start + page_size],
        "page": page, "page_size": page_size,
        "pages": max(1, (total + page_size - 1) // page_size),
        "as_on_date": as_on_date, "summary": summary,
    })


# ─────────────────────────────────────────────
# GET /inventory/current-stock
# ─────────────────────────────────────────────

async def _fetch_current_stock_grn_maps(tenant_id: str) -> tuple:
    """GRN date map (barcode -> most recent grnDate) + a design_no fallback
    map, factored out so it can run concurrently with the product/inventory
    fetches below instead of after them -- three independent network calls
    to Atlas overlapping on the event loop instead of running one after
    another cuts real wall-clock time roughly in half."""
    grn_date_map: dict = {}
    design_no_date_map: dict = {}
    async for grn in grn_collection.find(
        {"status": "Posted", "tenant_id": tenant_id},
        {"grnDate": 1, "items.barcode": 1, "items.design_no": 1, "_id": 0}
    ).batch_size(5000):
        grn_date = (grn.get("grnDate") or "")[:10]
        if not grn_date:
            continue
        for item in grn.get("items", []):
            bc = (item.get("barcode") or "").strip()
            if bc:
                existing = grn_date_map.get(bc, "")
                if grn_date > existing:
                    grn_date_map[bc] = grn_date
            dno = (item.get("design_no") or "").strip()
            if dno:
                existing = design_no_date_map.get(dno, "")
                if grn_date > existing:
                    design_no_date_map[dno] = grn_date
    return grn_date_map, design_no_date_map


async def _fetch_current_stock_map(tenant_id: str) -> dict:
    stock_map = {}
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = {
                "stockQty":    float(doc.get("stockQty", 0)),
                "rate":        float(doc.get("rate", 0)),
                "description": doc.get("description", ""),
                "division":    doc.get("division", ""),
                "section":     doc.get("section", ""),
                "department":  doc.get("department", ""),
                "source":      doc.get("source", ""),
                "vendor_name": doc.get("vendor_name", ""),
                "grn_no":      doc.get("grn_no", ""),
                "is_walkin":   doc.get("is_walkin", False),
            }
    return stock_map


async def _compute_current_stock_rows(tenant_id: str) -> List[dict]:
    """Full, unfiltered, unpaginated current-stock rows for a tenant -- the
    expensive part of /current-stock (Product Master + GRN + inventory, all
    joined). Shared by the live endpoint (cache-miss fallback) and the
    background refresh job (inventory_cache_job.py) so there is exactly one
    place this join logic lives."""
    product_master, (grn_date_map, design_no_date_map), stock_map = await asyncio.gather(
        build_product_master(tenant_id),
        _fetch_current_stock_grn_maps(tenant_id),
        _fetch_current_stock_map(tenant_id),
    )
    for bc, stk in stock_map.items():
        stk["grn_date"] = _grn_date_for(grn_date_map, bc, design_no_date_map, product_master.get(bc, {}).get("design_no", ""))

    all_barcodes = set(product_master.keys()) | set(stock_map.keys())

    rows = []
    for bc in all_barcodes:
        pm  = product_master.get(bc, {})
        stk = stock_map.get(bc, {})

        if pm.get("source") == "vendor" and bc not in stock_map:
            continue

        if bc in stock_map:
            qty        = stk["stockQty"]
            rate       = stk["rate"] if stk["rate"] > 0 else pm.get("cost_price", 0)
            qty_source = "grn"
        else:
            qty        = pm.get("initial_qty", 0)
            rate       = pm.get("cost_price", 0)
            qty_source = "product"

        raw_source  = pm.get("source") or stk.get("source") or "admin"
        vendor_name = pm.get("vendor_name") or stk.get("vendor_name", "")
        vendor_id   = pm.get("vendor_id", "")
        row_grn_no  = pm.get("grn_no") or stk.get("grn_no", "")
        grn_date    = stk.get("grn_date", "") or _grn_date_for(grn_date_map, bc, design_no_date_map, pm.get("design_no", ""))

        row = {
            "id":          pm.get("product_id", ""),
            "barcode":     bc,
            "sku":         pm.get("sku", ""),
            "design_no":   pm.get("design_no", ""),
            "brand":       pm.get("brand", ""),
            "product":     pm.get("product") or stk.get("description") or bc,
            "division":    pm.get("division") or stk.get("division", ""),
            "section":     pm.get("section")  or stk.get("section",  ""),
            "department":  pm.get("department") or stk.get("department", ""),
            "hsn_code":    pm.get("hsn_code", "") or stk.get("hsn_code", ""),
            "gst_rate":    pm.get("gst_rate", 0),
            "mrp":         pm.get("mrp", 0) or stk.get("mrp", 0),
            "source":      raw_source,
            "vendor_id":   vendor_id,
            "vendor_name": vendor_name,
            "grn_no":      row_grn_no,
            "grn_date":    grn_date,
            "is_walkin":   stk.get("is_walkin", False),
            "qty":         qty,
            "rate":        rate,
            "qty_source":  qty_source,
            "status":      stock_status(qty),
            "created_date": pm.get("created_date", ""),
            "updated_date": pm.get("updated_date", ""),
        }
        rows.append(row)

    return rows


_CURRENT_STOCK_STATUS_ORDER = {"Out of Stock": 2, "Low Stock": 1, "In Stock": 0}


def _current_stock_needs_fix(r: dict) -> bool:
    return not r["division"] or not r["section"] or not r["department"] or not r["hsn_code"] or not r["sku"]


_current_stock_refresh_in_progress: set = set()


async def refresh_current_stock_cache(tenant_id: str, _force: bool = False) -> int:
    """Recomputes /current-stock's full row set for one tenant and replaces
    its cached copy wholesale -- same delete-then-insert-per-tenant
    convention forecast_low_stock_alerts_collection already uses. Called on
    a schedule by inventory_cache_job.py, once inline as a cache-miss
    fallback by the endpoint itself, and once right after a GRN posts into
    central inventory (see grn_routes.py's post_grn) so newly-received stock
    doesn't sit invisible for a full scheduled cycle.

    Stored as ONE DOCUMENT PER ROW, not one big array document -- a single
    document holding a whole tenant's rows still has to cross the wire in
    full on every read, which measured just as slow as the live join it's
    meant to replace. Per-row documents (with a precomputed, index-friendly
    sort_key matching the endpoint's own sort order) let an unfiltered page
    load use a real server-side skip/limit instead of pulling everything.
    The matching summary/counts for the unfiltered view are precomputed
    once here too, into inventory_current_stock_meta_collection, so a plain
    page load never has to re-scan every row just to show totals.

    Guarded against overlapping refreshes for the same tenant -- the
    scheduled job, a cache-miss fallback, and a post-GRN trigger can all
    legitimately fire close together, and running two full joins for the
    same tenant at once only doubles the load on an already-throttled
    Atlas tier for no benefit (the second one would just overwrite the
    first's result). A second caller skips instead of queueing; `_force`
    (used by the cache-miss fallback, which has no result to serve
    otherwise) waits for the in-flight one instead of skipping.
    """
    if tenant_id in _current_stock_refresh_in_progress:
        if not _force:
            return -1
        while tenant_id in _current_stock_refresh_in_progress:
            await asyncio.sleep(0.5)
        return -1
    _current_stock_refresh_in_progress.add(tenant_id)
    try:
        return await _do_refresh_current_stock_cache(tenant_id)
    finally:
        _current_stock_refresh_in_progress.discard(tenant_id)


async def _do_refresh_current_stock_cache(tenant_id: str) -> int:
    rows = await _compute_current_stock_rows(tenant_id)
    now = datetime.utcnow()

    source_counts = {
        "all": len(rows),
        "admin": sum(1 for r in rows if r["source"] == "admin"),
        "vendor": sum(1 for r in rows if r["source"] == "vendor"),
        "grn": sum(1 for r in rows if r["source"] == "grn"),
        "data_hub_import": sum(1 for r in rows if r["source"] == "data_hub_import"),
    }
    needs_fix_count = sum(1 for r in rows if _current_stock_needs_fix(r))
    vendor_names = sorted({r["vendor_name"] for r in rows if r.get("vendor_name")})
    summary = {
        "in_stock": sum(1 for r in rows if r["status"]["label"] == "In Stock"),
        "low_stock": sum(1 for r in rows if r["status"]["label"] == "Low Stock"),
        "out_of_stock": sum(1 for r in rows if r["status"]["label"] == "Out of Stock"),
        "quantity": sum(r["qty"] for r in rows),
        "value": sum(r["qty"] * r["rate"] for r in rows if r["qty"] > 0),
    }

    docs = []
    for r in rows:
        order = _CURRENT_STOCK_STATUS_ORDER.get(r["status"]["label"], 3)
        doc = dict(r)
        doc["tenant_id"] = tenant_id
        doc["sort_key"] = f"{order}_{r['product'].lower()}"
        docs.append(doc)

    await inventory_current_stock_cache_collection.delete_many({"tenant_id": tenant_id})
    # Chunked, not one insert_many of the whole tenant -- on a throttled Atlas
    # tier a single bulk write carrying thousands of docs can itself exceed
    # the driver's socketTimeoutMS (measured directly: a 6,140-doc insert_many
    # timed out at 45s). Smaller chunks each finish inside that budget, and
    # one chunk timing out doesn't lose chunks already written -- the meta
    # doc below simply won't be upserted this cycle, so the next scheduled
    # run tries again from a clean delete_many.
    _CHUNK = 500
    for i in range(0, len(docs), _CHUNK):
        chunk = docs[i:i + _CHUNK]
        if chunk:
            await inventory_current_stock_cache_collection.insert_many(chunk, ordered=False)
    await inventory_current_stock_meta_collection.replace_one(
        {"tenant_id": tenant_id},
        {
            "tenant_id": tenant_id, "total": len(rows), "summary": summary,
            "source_counts": source_counts, "vendor_names": vendor_names,
            "needs_fix_count": needs_fix_count, "computed_at": now,
        },
        upsert=True,
    )
    return len(rows)


@router.get("/current-stock")
async def get_current_stock(
    division:   Optional[str] = Query(None),
    section:    Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    search:     Optional[str] = Query(None),
    source:     Optional[str] = Query(None),
    vendor:     Optional[str] = Query(None),
    needs_fix:  Optional[bool] = Query(None),
    created_from: Optional[str] = Query(None),
    created_to:   Optional[str] = Query(None),
    updated_from: Optional[str] = Query(None),
    updated_to:   Optional[str] = Query(None),
    grn_no:     Optional[str] = Query(None),
    page:       int           = Query(1, ge=1),
    page_size:  int           = Query(100, ge=25, le=250),
    ctx:        dict          = Depends(get_hq_tenant),
):
    tenant_id = ctx["tenant_id"]
    no_filters = not any([
        division, section, department, grn_no, created_from, created_to,
        updated_from, updated_to, search, source, vendor, needs_fix,
    ])
    # The "other" filters -- these narrow the row set BEFORE source_counts/
    # vendor_names/needs_fix_count get computed (see the full-fetch path
    # below), so the facet counts in the meta doc (computed over every row,
    # no filters at all) are only valid to reuse when none of these are set.
    # source/vendor/needs_fix alone are a genuinely common case -- clicking
    # a source tab (e.g. "GRN Inward") right after opening the page -- and
    # are each expressible as a direct Mongo filter, so they get their own
    # fast path below instead of falling through to a full-tenant fetch.
    other_filters_active = any([
        division, section, department, created_from, created_to,
        updated_from, updated_to, search,
    ])
    _cache_projection = {"_id": 0, "tenant_id": 0, "sort_key": 0}

    # Fast path: a plain, unfiltered page load (the overwhelming common
    # case) reads the small precomputed meta doc for totals/summary and uses
    # a real server-side skip/limit against the per-row cache -- only the
    # ~page_size rows actually shown ever cross the wire, instead of the
    # whole tenant's catalogue.
    if no_filters:
        meta = await inventory_current_stock_meta_collection.find_one({"tenant_id": tenant_id})
        if meta:
            start = (page - 1) * page_size
            cursor = inventory_current_stock_cache_collection.find(
                {"tenant_id": tenant_id}, _cache_projection
            ).sort("sort_key", 1).skip(start).limit(page_size)
            page_rows = [doc async for doc in cursor]
            total = meta["total"]
            return JSONResponse({
                "status": "success", "count": total, "data": page_rows,
                "page": page, "page_size": page_size,
                "pages": max(1, (total + page_size - 1) // page_size),
                "summary": meta["summary"], "source_counts": meta["source_counts"],
                "vendor_names": meta["vendor_names"], "needs_fix_count": meta["needs_fix_count"],
                "cached_at": meta["computed_at"].isoformat() + "Z" if meta.get("computed_at") else None,
            })
        # Cold start (no cache built yet for this tenant at all) falls
        # through to the full-fetch path below, same as a filtered request.

    # Fast path #2: only source/vendor/needs_fix/grn_no selected (a tab
    # click or a single GRN's "Print Labels" lookup, not a combined filter
    # search) -- push the filter into Mongo itself instead of pulling every
    # one of the tenant's rows across the wire just to throw most of them
    # away in Python. This is the path a plain source-tab click (e.g. "GRN
    # Inward") -- and, separately, the GRN detail screen's grn_no-only
    # lookup for its Print Labels button -- were hitting the slow
    # full-fetch path for.
    elif not other_filters_active:
        meta = await inventory_current_stock_meta_collection.find_one({"tenant_id": tenant_id})
        if meta:
            mongo_query: Dict[str, Any] = {"tenant_id": tenant_id}
            if source and source != "all":
                mongo_query["source"] = source
            if vendor:
                mongo_query["vendor_name"] = vendor
            if grn_no:
                mongo_query["grn_no"] = grn_no
            if needs_fix:
                blank_fields = ["division", "section", "department", "hsn_code", "sku"]
                mongo_query["$or"] = (
                    [{f: {"$in": [None, ""]}} for f in blank_fields]
                    + [{f: {"$exists": False}} for f in blank_fields]
                )
            start = (page - 1) * page_size
            total = await inventory_current_stock_cache_collection.count_documents(mongo_query)
            cursor = inventory_current_stock_cache_collection.find(
                mongo_query, _cache_projection
            ).sort("sort_key", 1).skip(start).limit(page_size)
            page_rows = [doc async for doc in cursor]
            return JSONResponse({
                "status": "success", "count": total, "data": page_rows,
                "page": page, "page_size": page_size,
                "pages": max(1, (total + page_size - 1) // page_size),
                "summary": meta["summary"], "source_counts": meta["source_counts"],
                "vendor_names": meta["vendor_names"], "needs_fix_count": meta["needs_fix_count"],
                "cached_at": meta["computed_at"].isoformat() + "Z" if meta.get("computed_at") else None,
            })
        # Cold start falls through to the full-fetch path below.

    # Any filter is set, or this is a tenant's first-ever request before the
    # background job has run -- both need the full row set in memory, same
    # as this endpoint always worked, just reading it from the
    # already-joined cache collection instead of redoing the live Product
    # Master + GRN + inventory join on every request.
    cursor = inventory_current_stock_cache_collection.find(
        {"tenant_id": tenant_id}, _cache_projection
    ).batch_size(5000)
    rows = [doc async for doc in cursor]
    if rows:
        meta = await inventory_current_stock_meta_collection.find_one(
            {"tenant_id": tenant_id}, {"computed_at": 1, "_id": 0}
        )
        cached_at = meta.get("computed_at") if meta else None
    else:
        await refresh_current_stock_cache(tenant_id, _force=True)
        cursor = inventory_current_stock_cache_collection.find(
            {"tenant_id": tenant_id}, _cache_projection
        ).batch_size(5000)
        rows = [doc async for doc in cursor]
        cached_at = datetime.utcnow()

    if division:
        rows = [r for r in rows if r["division"] == division]
    if section:
        rows = [r for r in rows if r["section"] == section]
    if department:
        rows = [r for r in rows if r["department"] == department]
    if grn_no:
        rows = [r for r in rows if r["grn_no"] == grn_no]

    # Date-wise filtering on when the product was created vs. last
    # touched (e.g. "Fixed") in Product Master -- plain string compares
    # since both are already normalized to "YYYY-MM-DD", which sorts the
    # same lexicographically as chronologically.
    if created_from:
        rows = [r for r in rows if r["created_date"] and r["created_date"] >= created_from]
    if created_to:
        rows = [r for r in rows if r["created_date"] and r["created_date"] <= created_to]
    if updated_from:
        rows = [r for r in rows if r["updated_date"] and r["updated_date"] >= updated_from]
    if updated_to:
        rows = [r for r in rows if r["updated_date"] and r["updated_date"] <= updated_to]

    if search:
        s = search.strip().lower()
        rows = [
            r for r in rows
            if s in r["product"].lower()
            or s in r["sku"].lower()
            or s in r["barcode"].lower()
            or s in (r["vendor_name"] or "").lower()
            or s in (r["grn_no"] or "").lower()
        ]

    # Same "missing something" check the frontend's own ⚠ Fix badge uses
    # (InventoryManagementCurrentStockList.jsx's `isMissing`) -- kept here too
    # so "Needs Fix" can be a real server-side filter across all pages,
    # not just a badge on whatever page happens to be on screen. Most
    # commonly hits GRN-auto-created products (division/section/department/
    # hsn_code/sku are never known at receipt time) right after a GRN.
    def _needs_fix(r: dict) -> bool:
        return not r["division"] or not r["section"] or not r["department"] or not r["hsn_code"] or not r["sku"]

    source_counts = {
        "all": len(rows),
        "admin": sum(1 for r in rows if r["source"] == "admin"),
        "vendor": sum(1 for r in rows if r["source"] == "vendor"),
        "grn": sum(1 for r in rows if r["source"] == "grn"),
        "data_hub_import": sum(1 for r in rows if r["source"] == "data_hub_import"),
    }
    needs_fix_count = sum(1 for r in rows if _needs_fix(r))
    vendor_names = sorted({r["vendor_name"] for r in rows if r.get("vendor_name")})
    if source and source != "all":
        rows = [r for r in rows if r["source"] == source]
    if vendor:
        rows = [r for r in rows if r.get("vendor_name") == vendor]
    if needs_fix:
        rows = [r for r in rows if _needs_fix(r)]

    status_order = {"Out of Stock": 2, "Low Stock": 1, "In Stock": 0}
    rows.sort(key=lambda r: (status_order.get(r["status"]["label"], 3), r["product"].lower()))

    total = len(rows)
    summary = {
        "in_stock": sum(1 for r in rows if r["status"]["label"] == "In Stock"),
        "low_stock": sum(1 for r in rows if r["status"]["label"] == "Low Stock"),
        "out_of_stock": sum(1 for r in rows if r["status"]["label"] == "Out of Stock"),
        "quantity": sum(r["qty"] for r in rows),
        "value": sum(r["qty"] * r["rate"] for r in rows if r["qty"] > 0),
    }
    start = (page - 1) * page_size
    return JSONResponse({
        "status": "success", "count": total, "data": rows[start:start + page_size],
        "page": page, "page_size": page_size,
        "pages": max(1, (total + page_size - 1) // page_size),
        "summary": summary, "source_counts": source_counts, "vendor_names": vendor_names,
        "needs_fix_count": needs_fix_count,
        "cached_at": cached_at.isoformat() + "Z" if cached_at else None,
    })


# ─────────────────────────────────────────────
# GET /inventory/stock-summary
# ─────────────────────────────────────────────

@router.get("/stock-summary")
async def get_stock_summary(ctx: dict = Depends(get_hq_tenant)):
    tenant_id = ctx["tenant_id"]
    product_master = await build_product_master(tenant_id)

    stock_map = {}
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = {
                "stockQty": float(doc.get("stockQty", 0)),
                "rate":     float(doc.get("rate", 0)),
                "source":   doc.get("source", ""),
            }

    all_barcodes = set(product_master.keys()) | set(stock_map.keys())

    total = in_stock = low_stock = out_of_stock = 0
    total_value        = 0.0
    division_breakdown = {}
    source_breakdown   = {"admin": 0, "vendor": 0, "grn": 0, "unknown": 0}
    vendor_breakdown   = {}

    for bc in all_barcodes:
        pm  = product_master.get(bc, {})
        stk = stock_map.get(bc, {})

        if bc in stock_map:
            qty  = stk["stockQty"]
            rate = stk["rate"] if stk["rate"] > 0 else pm.get("cost_price", 0)
        else:
            qty  = pm.get("initial_qty", 0)
            rate = pm.get("cost_price", 0)

        total       += 1
        total_value += qty * rate
        s = stock_status(qty)["label"]
        if s == "In Stock":    in_stock     += 1
        elif s == "Low Stock": low_stock    += 1
        else:                  out_of_stock += 1

        source = pm.get("source") or stk.get("source") or "unknown"
        source_breakdown[source] = source_breakdown.get(source, 0) + 1

        div = pm.get("division") or "Unclassified"
        if div not in division_breakdown:
            division_breakdown[div] = {"total": 0, "in_stock": 0, "low_stock": 0, "out_of_stock": 0, "value": 0.0}
        division_breakdown[div]["total"]  += 1
        division_breakdown[div]["value"]  += qty * rate
        if s == "In Stock":    division_breakdown[div]["in_stock"]     += 1
        elif s == "Low Stock": division_breakdown[div]["low_stock"]    += 1
        else:                  division_breakdown[div]["out_of_stock"] += 1

        vname = pm.get("vendor_name") or ""
        if vname:
            if vname not in vendor_breakdown:
                vendor_breakdown[vname] = {"vendor_id": pm.get("vendor_id", ""), "total": 0, "in_stock": 0, "low_stock": 0, "out_of_stock": 0, "value": 0.0}
            vendor_breakdown[vname]["total"]  += 1
            vendor_breakdown[vname]["value"]  += qty * rate
            if s == "In Stock":    vendor_breakdown[vname]["in_stock"]     += 1
            elif s == "Low Stock": vendor_breakdown[vname]["low_stock"]    += 1
            else:                  vendor_breakdown[vname]["out_of_stock"] += 1

    return JSONResponse({
        "status": "success",
        "summary": {
            "total_skus":   total,
            "in_stock":     in_stock,
            "low_stock":    low_stock,
            "out_of_stock": out_of_stock,
            "total_value":  round(total_value, 2),
        },
        "by_division": division_breakdown,
        "by_source":   source_breakdown,
        "by_vendor":   vendor_breakdown,
    })


# ─────────────────────────────────────────────
# GET /inventory/barcode/{barcode}
# ─────────────────────────────────────────────

@router.get("/barcode/{barcode}")
async def get_stock_by_barcode(barcode: str, ctx: dict = Depends(get_hq_tenant)):
    tenant_id      = ctx["tenant_id"]
    barcode        = barcode.strip()
    product_master = await build_product_master(tenant_id)
    stk_doc        = await inventory_collection.find_one({"barcode": barcode, "tenant_id": tenant_id})
    pm             = product_master.get(barcode, {})

    if not pm and not stk_doc:
        raise HTTPException(status_code=404, detail=f"Barcode '{barcode}' not found in products or stock.")

    if stk_doc:
        qty  = float(stk_doc.get("stockQty", 0))
        rate = float(stk_doc.get("rate", 0)) or pm.get("cost_price", 0)
    else:
        qty  = pm.get("initial_qty", 0)
        rate = pm.get("cost_price", 0)

    return {
        "barcode":     barcode,
        "sku":         pm.get("sku", ""),
        "product":     pm.get("product", stk_doc.get("description", barcode) if stk_doc else barcode),
        "division":    pm.get("division", ""),
        "section":     pm.get("section", ""),
        "department":  pm.get("department", ""),
        "source":      pm.get("source") or (stk_doc.get("source", "unknown") if stk_doc else "unknown"),
        "vendor_id":   pm.get("vendor_id", ""),
        "vendor_name": pm.get("vendor_name", "") or (stk_doc.get("vendor_name", "") if stk_doc else ""),
        "grn_no":      pm.get("grn_no", "") or (stk_doc.get("grn_no", "") if stk_doc else ""),
        "qty":         qty,
        "rate":        rate,
        "status":      stock_status(qty),
    }


# ─────────────────────────────────────────────
# POST /inventory/adjust
# ─────────────────────────────────────────────

@router.post("/adjust")
async def manual_adjustment(payload: dict, ctx: dict = Depends(get_hq_tenant)):
    tenant_id   = ctx["tenant_id"]
    barcode     = (payload.get("barcode") or "").strip()
    qty_change  = float(payload.get("qty_change", 0))
    reason      = (payload.get("reason") or "").strip()
    adjusted_by = (payload.get("adjustedBy") or "").strip()

    if not barcode:
        raise HTTPException(status_code=400, detail="barcode is required")
    if qty_change == 0:
        raise HTTPException(status_code=400, detail="qty_change cannot be zero")
    if not reason:
        raise HTTPException(status_code=400, detail="reason is required for audit trail")

    product_master = await build_product_master(tenant_id)
    stk_doc        = await inventory_collection.find_one({"barcode": barcode, "tenant_id": tenant_id})
    pm             = product_master.get(barcode, {})

    if not stk_doc:
        await inventory_collection.insert_one({
            "barcode":     barcode,
            "tenant_id":   tenant_id,
            "stockQty":    pm.get("initial_qty", 0),
            "rate":        pm.get("cost_price", 0),
            "description": pm.get("product", ""),
            "sku":         pm.get("sku", ""),
            "division":    pm.get("division", ""),
            "section":     pm.get("section", ""),
            "department":  pm.get("department", ""),
            "source":      pm.get("source", "admin"),
            "vendor_name": pm.get("vendor_name", ""),
            "grn_no":      pm.get("grn_no", ""),
            "createdAt":   datetime.utcnow(),
        })

    await inventory_collection.update_one(
        {"barcode": barcode, "tenant_id": tenant_id},
        {
            "$inc": {"stockQty": qty_change},
            "$push": {
                "adjustments": {
                    "qty_change":  qty_change,
                    "reason":      reason,
                    "adjustedBy":  adjusted_by,
                    "adjustedAt":  datetime.utcnow().isoformat(),
                }
            },
        },
        upsert=True,
    )

    doc     = await inventory_collection.find_one({"barcode": barcode, "tenant_id": tenant_id})
    new_qty = float(doc.get("stockQty", 0)) if doc else 0.0
    return {"status": "success", "barcode": barcode, "qty_change": qty_change, "new_qty": new_qty, "reason": reason}


# ─────────────────────────────────────────────
# GET /inventory/low-stock-alerts
# ─────────────────────────────────────────────

@router.get("/low-stock-alerts")
async def get_low_stock_alerts(threshold: int = Query(20), ctx: dict = Depends(get_hq_tenant)):
    tenant_id = ctx["tenant_id"]
    product_master = await build_product_master(tenant_id)

    stock_map = {}
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = float(doc.get("stockQty", 0))

    alerts = []
    all_barcodes = set(product_master.keys()) | set(stock_map.keys())

    for bc in all_barcodes:
        pm  = product_master.get(bc, {})
        qty = stock_map[bc] if bc in stock_map else pm.get("initial_qty", 0)
        if qty <= threshold:
            alerts.append({
                "barcode":     bc,
                "product":     pm.get("product", bc),
                "sku":         pm.get("sku", ""),
                "division":    pm.get("division", ""),
                "source":      pm.get("source", "unknown"),
                "vendor_id":   pm.get("vendor_id", ""),
                "vendor_name": pm.get("vendor_name", ""),
                "grn_no":      pm.get("grn_no", ""),
                "qty":         qty,
                "status":      stock_status(qty),
            })

    alerts.sort(key=lambda r: r["qty"])
    return JSONResponse({"status": "success", "count": len(alerts), "data": alerts})


# ─────────────────────────────────────────────
# DELETE /inventory/delete/{barcode}
# ─────────────────────────────────────────────

@router.delete("/delete/{barcode}")
async def delete_stock(barcode: str, ctx: dict = Depends(get_hq_tenant)):
    barcode = barcode.strip()
    result  = await inventory_collection.delete_one({"barcode": barcode, "tenant_id": ctx["tenant_id"]})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Item not found in inventory")
    return {"status": "success", "deleted": True, "barcode": barcode}


# ─────────────────────────────────────────────
# GET /inventory/diagnose/{barcode}
# ─────────────────────────────────────────────

@router.get("/diagnose/{barcode}")
async def diagnose_barcode(barcode: str, ctx: dict = Depends(get_hq_tenant)):
    tenant_id  = ctx["tenant_id"]
    barcode    = barcode.strip()
    inv_doc    = await inventory_collection.find_one({"barcode": barcode, "tenant_id": tenant_id})
    actual_qty = float(inv_doc.get("stockQty", 0)) if inv_doc else 0.0

    prod_simple  = await product_collection.find_one({"barcode": barcode, "tenant_id": tenant_id}, {"_id": 0})
    prod_variant = await product_collection.find_one(
        {"variants.barcode": barcode, "tenant_id": tenant_id},
        {"_id": 0, "product_name": 1, "variants.$": 1, "vendor_id": 1, "vendor_name": 1, "created_by": 1, "source": 1, "grn_no": 1}
    )

    if inv_doc:
        effective_qty = actual_qty
        qty_source    = "grn (inventory_collection)"
    elif prod_simple:
        effective_qty = float(prod_simple.get("quantity", 0) or 0)
        qty_source    = "product fallback (quantity field)"
    elif prod_variant:
        v = prod_variant.get("variants", [{}])[0]
        effective_qty = float(v.get("stock", 0) or 0)
        qty_source    = "product fallback (variant.stock field)"
    else:
        effective_qty = 0
        qty_source    = "not found anywhere"

    grn_entries  = []
    expected_qty = 0.0
    async for grn in grn_collection.find({"status": "Posted", "items.barcode": barcode, "tenant_id": tenant_id}):
        for item in grn.get("items", []):
            if (item.get("barcode") or "").strip() == barcode:
                inward = float(item.get("inwardQty", 0))
                expected_qty += inward
                grn_entries.append({"grnNo": grn.get("grnNo"), "grnDate": grn.get("grnDate"), "grcNo": grn.get("grcNo"), "poNo": grn.get("poNo"), "inwardQty": inward, "status": grn.get("status")})

    cancelled_entries = []
    cancelled_qty     = 0.0
    async for grn in grn_collection.find({"status": "Cancelled", "items.barcode": barcode, "tenant_id": tenant_id}):
        for item in grn.get("items", []):
            if (item.get("barcode") or "").strip() == barcode:
                inward = float(item.get("inwardQty", 0))
                cancelled_qty += inward
                cancelled_entries.append({"grnNo": grn.get("grnNo"), "inwardQty": inward, "status": "Cancelled (reversed)"})

    net_expected = round(expected_qty - cancelled_qty, 4)
    diff         = round(net_expected - actual_qty, 4)

    source_doc      = prod_simple or prod_variant
    resolved_source = resolve_source(source_doc) if source_doc else "unknown"
    vendor_name_map = await build_vendor_name_map(tenant_id)
    resolved_vname  = get_vendor_name(source_doc, vendor_name_map) if source_doc else ""
    resolved_vid    = str((source_doc or {}).get("vendor_id") or "")
    resolved_grn_no = (source_doc or {}).get("grn_no", "") or (inv_doc.get("grn_no", "") if inv_doc else "")

    return {
        "barcode":     barcode,
        "source":      resolved_source,
        "vendor_id":   resolved_vid,
        "vendor_name": resolved_vname,
        "grn_no":      resolved_grn_no,
        "inventory_record": {
            "exists":      inv_doc is not None,
            "stockQty":    actual_qty,
            "rate":        float(inv_doc.get("rate", 0)) if inv_doc else 0,
            "description": inv_doc.get("description", "") if inv_doc else "",
        },
        "product_record": {
            "simple_product":  prod_simple  is not None,
            "variant_product": prod_variant is not None,
            "name": (
                prod_simple.get("product_name")  if prod_simple
                else prod_variant.get("product_name") if prod_variant
                else "NOT FOUND"
            ),
        },
        "effective_display": {"qty": effective_qty, "source": qty_source},
        "grn_history": {
            "posted_grns":      grn_entries,
            "posted_total":     round(expected_qty, 4),
            "cancelled_grns":   cancelled_entries,
            "cancelled_total":  round(cancelled_qty, 4),
            "net_expected_qty": net_expected,
        },
        "stock_check": {
            "actual_qty":   actual_qty,
            "expected_qty": net_expected,
            "difference":   diff,
            "in_sync":      abs(diff) < 0.001,
            "verdict": "✓ In sync" if abs(diff) < 0.001 else f"✗ Out of sync by {diff}",
        },
    }


# ─────────────────────────────────────────────
# POST /inventory/resync-from-grns
# ─────────────────────────────────────────────

@router.post("/resync-from-grns")
async def resync_from_grns(payload: dict = {}, ctx: dict = Depends(get_hq_tenant)):
    if not payload.get("confirm"):
        raise HTTPException(status_code=400, detail="Pass { confirm: true } to run resync.")

    tenant_id = ctx["tenant_id"]
    qty_map: dict = {}
    async for grn in grn_collection.find({"status": "Posted", "tenant_id": tenant_id}):
        for item in grn.get("items", []):
            bc     = (item.get("barcode") or "").strip()
            inward = float(item.get("inwardQty", 0))
            rate   = float(item.get("rate", 0))
            desc   = item.get("description", "")
            if not bc or inward == 0:
                continue
            if bc not in qty_map:
                qty_map[bc] = {"qty": 0.0, "rate": rate, "description": desc,
                               "grn_no": grn.get("grnNo", ""), "vendor": grn.get("vendorName", "")}
            qty_map[bc]["qty"] += inward

    async for grn in grn_collection.find({"status": "Cancelled", "tenant_id": tenant_id}):
        for item in grn.get("items", []):
            bc     = (item.get("barcode") or "").strip()
            inward = float(item.get("inwardQty", 0))
            if not bc or inward == 0:
                continue
            if bc in qty_map:
                qty_map[bc]["qty"] -= inward

    product_master = await build_product_master(tenant_id)

    updated = 0
    for bc, data in qty_map.items():
        net_qty = round(data["qty"], 4)
        pm      = product_master.get(bc, {})
        is_walkin = bc.startswith("ITEM/") or bc.startswith("WALKIN/")
        source  = pm.get("source") or ("grn" if is_walkin else "admin")
        await inventory_collection.update_one(
            {"barcode": bc, "tenant_id": tenant_id},
            {"$set": {
                "barcode":     bc,
                "tenant_id":   tenant_id,
                "stockQty":    net_qty,
                "rate":        data["rate"],
                "description": data["description"],
                "vendor_name": pm.get("vendor_name", "") or data.get("vendor", ""),
                "source":      source,
                "grn_no":      pm.get("grn_no", "") or data.get("grn_no", ""),
                "is_walkin":   is_walkin,
                "resynced_at": datetime.utcnow(),
            }},
            upsert=True,
        )
        updated += 1

    return {"status": "success", "message": f"Resynced {updated} barcode(s) from GRN history.", "barcodes_updated": list(qty_map.keys())}


# ─────────────────────────────────────────────
# GET /inventory/stock-ledger
# ─────────────────────────────────────────────

async def _collect_ledger_rows(tenant_id: str, store_id: Optional[str], ctx: dict, product_master: dict, since: Optional[str] = None) -> list:
    """
    Shared by /stock-ledger and /daily-stock-movement — every stock-moving
    event combining:
      1. GRN Posted items     → doc_type = "GRN (Purchase In)"
      2. GRN Cancelled items  → doc_type = "GRN Reversal"
      3. inventory adjustments → doc_type = "Adjustment" / "POS Sale" / "POS Return"

    `since` (YYYY-MM-DD) pushes a lower date bound down into both queries
    instead of pulling the tenant's *entire* lifetime ledger into Python on
    every call -- without it, this replays every GRN and every POS sale/
    adjustment ever recorded, which only gets slower the longer a tenant has
    been live. Callers that only need recent movements (e.g. /hierarchy-
    sales-report reconstructing qty as of a given date) should pass it;
    /stock-ledger passes its own from_date filter through so "no filter"
    still means "full history", unchanged.
    """
    rows = []

    # ── 1. GRN movements ────────────────────────────────────────────────
    grn_query = {"status": {"$in": ["Posted", "Cancelled"]}, "tenant_id": tenant_id}
    if store_id:
        grn_query["receiving_store_id"] = store_id
    if since:
        grn_query["grnDate"] = {"$gte": since}
    async for grn in grn_collection.find(grn_query).batch_size(5000):
        grn_no    = grn.get("grnNo", "")
        grn_date  = (grn.get("grnDate") or "")[:10]
        vendor    = grn.get("vendorName", "")
        wh        = grn.get("receiving_store_name", "") or grn.get("warehouseCode", "") or (ctx.get("store_name") if store_id else "Main Warehouse") or "Store"
        is_posted = grn.get("status") == "Posted"
        doc_type  = "GRN (Purchase In)" if is_posted else "GRN Reversal"

        for item in grn.get("items", []):
            bc     = (item.get("barcode") or "").strip()
            inward = float(item.get("inwardQty", 0))
            rate   = float(item.get("rate", 0))
            desc   = item.get("description", "")
            if not bc or inward == 0:
                continue

            pm      = product_master.get(bc, {})
            in_qty  = inward if is_posted else 0
            out_qty = inward if not is_posted else 0

            rows.append({
                "date":       grn_date,
                "doc_type":   doc_type,
                "doc_no":     grn_no,
                "barcode":    bc,
                "sku":        pm.get("sku", ""),
                "product":    pm.get("product") or desc or bc,
                "division":   pm.get("division", ""),
                "section":    pm.get("section", ""),
                "department": pm.get("department", ""),
                "warehouse":  wh,
                "in_qty":     round(in_qty, 3),
                "out_qty":    round(out_qty, 3),
                "rate":       rate,
                "value":      round(inward * rate, 2),
                "ref":        f"Vendor: {vendor}" if vendor else grn_no,
                "remarks":    grn.get("remarks", ""),
                "source":     "grn",
            })

    # ── 2. Manual adjustments from inventory_collection ──────────────────
    adjustment_query = {"tenant_id": tenant_id, "adjustments": {"$exists": True, "$not": {"$size": 0}}}
    adjustment_collection = inventory_collection
    if store_id:
        adjustment_collection = store_stock_collection
        adjustment_query["store_id"] = store_id
    if since:
        # $elemMatch both narrows to docs that actually have a qualifying
        # adjustment (skipping items untouched since `since` entirely) and
        # replaces the plain exists/non-empty check above.
        adjustment_query["adjustments"] = {"$elemMatch": {"adjustedAt": {"$gte": since}}}
    async for doc in adjustment_collection.find(adjustment_query).batch_size(5000):
        bc = (doc.get("barcode") or "").strip()
        if not bc:
            continue
        pm = product_master.get(bc, {})

        for adj in doc.get("adjustments", []):
            adjusted_at = (adj.get("adjustedAt") or "")[:10]
            if since and adjusted_at < since:
                continue
            qty_change  = float(adj.get("qty_change", 0))
            reason      = adj.get("reason", "")
            adjusted_by = adj.get("adjustedBy", "")

            in_qty  = qty_change if qty_change > 0 else 0
            out_qty = abs(qty_change) if qty_change < 0 else 0

            source = adj.get("source", "")
            doc_type = "POS Return" if source == "pos_sale" and qty_change > 0 else "POS Sale" if source == "pos_sale" else "Adjustment"
            rate = float(doc.get("rate", 0))
            rows.append({
                "date":       adjusted_at,
                "doc_type":   doc_type,
                "doc_no":     adj.get("ref_no") or f"ADJ-{bc[:8]}",
                "barcode":    bc,
                "sku":        pm.get("sku", ""),
                "product":    pm.get("product") or doc.get("description", bc),
                "division":   pm.get("division", ""),
                "section":    pm.get("section", ""),
                "department": pm.get("department", ""),
                "warehouse":  doc.get("store_name", "") or (ctx.get("store_name") if store_id else "Main Warehouse") or "Store",
                "in_qty":     round(in_qty, 3),
                "out_qty":    round(out_qty, 3),
                "rate":       rate,
                # Was hardcoded to 0.0 regardless of rate — every POS
                # Sale/Return and manual adjustment row showed ₹0.00 in
                # Value no matter what the item actually sold for. The
                # GRN branch right above already computes this correctly
                # (inward * rate); adjustments just never got the same
                # treatment.
                "value":      round(abs(qty_change) * rate, 2),
                "ref":        f"By: {adjusted_by}" if adjusted_by else "Manual",
                "remarks":    reason,
                "source":     "adjustment",
            })

    return rows


@router.get("/stock-ledger")
async def get_stock_ledger(
    division:      Optional[str] = Query(None),
    section:       Optional[str] = Query(None),
    department:    Optional[str] = Query(None),
    movement_type: Optional[str] = Query(None),
    warehouse:     Optional[str] = Query(None),
    from_date:     Optional[str] = Query(None),
    to_date:       Optional[str] = Query(None),
    search:        Optional[str] = Query(None),
    ctx:           dict          = Depends(get_any_tenant),
):
    tenant_id = ctx["tenant_id"]
    store_id = active_store_id(ctx)
    product_master = await build_product_master(tenant_id)
    rows = await _collect_ledger_rows(tenant_id, store_id, ctx, product_master, since=from_date)

    # ── Apply filters ─────────────────────────────────────────────────────
    if division:
        rows = [r for r in rows if r["division"] == division]
    if section:
        rows = [r for r in rows if r["section"] == section]
    if department:
        rows = [r for r in rows if r["department"] == department]
    if movement_type and movement_type != "All":
        rows = [r for r in rows if r["doc_type"] == movement_type]
    if warehouse and warehouse != "All":
        rows = [r for r in rows if r["warehouse"] == warehouse]
    if from_date:
        rows = [r for r in rows if r["date"] >= from_date]
    if to_date:
        rows = [r for r in rows if r["date"] <= to_date]
    if search:
        s = search.strip().lower()
        rows = [
            r for r in rows
            if s in r["product"].lower()
            or s in r["sku"].lower()
            or s in r["barcode"].lower()
            or s in r["doc_no"].lower()
        ]

    rows.sort(key=lambda r: r["date"], reverse=True)

    return JSONResponse({
        "status": "success",
        "count":  len(rows),
        "data":   rows,
    })


# ─────────────────────────────────────────────────────────────────────────────
# REORDER RULES ROUTES
# ─────────────────────────────────────────────────────────────────────────────

def reorder_status(current: float, level: float) -> str:
    if not level:
        return "NA"
    return "LOW" if current <= level else "OK"


@router.get("/reorder-rules")
async def get_reorder_rules(
    division:   Optional[str] = Query(None),
    section:    Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    warehouse:  Optional[str] = Query(None),
    search:     Optional[str] = Query(None),
    low_only:   bool          = Query(False),
    ctx:        dict          = Depends(get_hq_tenant),
    _tab:       dict          = Depends(require_staff_tab("stock.reorderLevel")),
):
    tenant_id = ctx["tenant_id"]

    stock_map: dict = {}
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        identity = doc.get("stock_identity") or stock_identity(doc)
        if bc:
            stock_map[bc] = float(doc.get("stockQty", 0) or 0)
        if identity:
            stock_map[identity] = stock_map.get(identity, 0) + float(doc.get("stockQty", 0) or 0)

    product_qty_map: dict = {}
    async for p in product_collection.find(
        {"has_variants": False, "tenant_id": tenant_id},
        {"barcode": 1, "quantity": 1, "_id": 0}
    ):
        bc = (p.get("barcode") or "").strip()
        if bc:
            product_qty_map[bc] = float(p.get("quantity", 0) or 0)

    rows = []
    async for doc in reorder_rules_collection.find({"tenant_id": tenant_id}):
        bc            = (doc.get("barcode") or "").strip()
        reorder_level = float(doc.get("reorder_level", 0) or 0)
        reorder_qty   = float(doc.get("reorder_qty", 0) or 0)
        lead_time     = int(doc.get("lead_time_days", 0) or 0)

        identity = doc.get("stock_identity") or stock_identity(doc)
        current_stock = stock_map.get(identity, stock_map.get(bc, product_qty_map.get(bc, 0)))

        status = reorder_status(current_stock, reorder_level)

        rows.append({
            "id":            str(doc["_id"]),
            "division":      doc.get("division", ""),
            "section":       doc.get("section", ""),
            "department":    doc.get("department", ""),
            "sku":           doc.get("sku", ""),
            "barcode":       bc,
            "stock_identity": identity,
            "product":       doc.get("product", ""),
            "warehouse":     doc.get("warehouse", ""),
            "current_stock": round(current_stock, 3),
            "reorder_level": reorder_level,
            "reorder_qty":   reorder_qty,
            "lead_time_days":lead_time,
            "supplier":      doc.get("supplier", ""),
            "remarks":       doc.get("remarks", ""),
            "status":        status,
            "created_at":    str(doc.get("created_at", "")),
            "updated_at":    str(doc.get("updated_at", "")),
        })

    if division:
        rows = [r for r in rows if r["division"] == division]
    if section:
        rows = [r for r in rows if r["section"] == section]
    if department:
        rows = [r for r in rows if r["department"] == department]
    if warehouse and warehouse != "All":
        rows = [r for r in rows if r["warehouse"] == warehouse]
    if low_only:
        rows = [r for r in rows if r["status"] == "LOW"]
    if search:
        s = search.strip().lower()
        rows = [
            r for r in rows
            if s in r["product"].lower()
            or s in r["sku"].lower()
            or s in r["barcode"].lower()
        ]

    rows.sort(key=lambda r: (r["status"] != "LOW", r["product"].lower()))

    return JSONResponse({"status": "success", "count": len(rows), "data": rows})


@router.post("/reorder-rules", status_code=201)
async def create_reorder_rule(payload: dict, ctx: dict = Depends(get_hq_tenant),
                               _tab: dict = Depends(require_staff_tab("stock.reorderLevel"))):
    tenant_id = ctx["tenant_id"]
    barcode = (payload.get("barcode") or "").strip()
    sku     = (payload.get("sku") or "").strip()
    product = (payload.get("product") or "").strip()

    if not barcode and not sku:
        raise HTTPException(status_code=400, detail="barcode or sku is required")

    warehouse = (payload.get("warehouse") or "").strip()
    inventory = await inventory_collection.find_one({"barcode": barcode, "tenant_id": tenant_id}) if barcode else None
    identity = identity_fields({**(inventory or {}), **payload, "barcode": barcode})
    existing  = await reorder_rules_collection.find_one(
        {"tenant_id": tenant_id, "warehouse": warehouse, "$or": [{"stock_identity": identity["stock_identity"]}, {"barcode": barcode}]}
    )
    if existing:
        raise HTTPException(
            status_code=400,
            detail=f"A reorder rule already exists for barcode '{barcode}' in warehouse '{warehouse}'."
        )

    doc = {
        "division":       (payload.get("division")    or "").strip(),
        "section":        (payload.get("section")     or "").strip(),
        "department":     (payload.get("department")  or "").strip(),
        "sku":            sku,
        "barcode":        barcode,
        "product":        product,
        "warehouse":      warehouse,
        "reorder_level":  float(payload.get("reorder_level",  0) or 0),
        "reorder_qty":    float(payload.get("reorder_qty",    0) or 0),
        "lead_time_days": int(payload.get("lead_time_days",   0) or 0),
        "supplier":       (payload.get("supplier") or "").strip(),
        "remarks":        (payload.get("remarks")  or "").strip(),
        "tenant_id":      tenant_id,
        "created_at":     datetime.utcnow(),
        "updated_at":     datetime.utcnow(),
        **identity,
    }

    result = await reorder_rules_collection.insert_one(doc)
    return {"message": "Reorder rule created", "id": str(result.inserted_id)}


@router.put("/reorder-rules/{rule_id}")
async def update_reorder_rule(rule_id: str, payload: dict, ctx: dict = Depends(get_hq_tenant),
                               _tab: dict = Depends(require_staff_tab("stock.reorderLevel"))):
    try:
        oid = ObjectId(rule_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid rule ID")

    existing = await reorder_rules_collection.find_one({"_id": oid, "tenant_id": ctx["tenant_id"]})
    if not existing:
        raise HTTPException(status_code=404, detail="Reorder rule not found")

    barcode = (payload.get("barcode") or "").strip()
    inventory = await inventory_collection.find_one({"barcode": barcode, "tenant_id": ctx["tenant_id"]}) if barcode else None
    identity = identity_fields({**(inventory or {}), **payload, "barcode": barcode})
    update = {
        "division":       (payload.get("division")    or "").strip(),
        "section":        (payload.get("section")     or "").strip(),
        "department":     (payload.get("department")  or "").strip(),
        "sku":            (payload.get("sku")         or "").strip(),
        "barcode":        (payload.get("barcode")     or "").strip(),
        "product":        (payload.get("product")     or "").strip(),
        "warehouse":      (payload.get("warehouse")   or "").strip(),
        "reorder_level":  float(payload.get("reorder_level",  0) or 0),
        "reorder_qty":    float(payload.get("reorder_qty",    0) or 0),
        "lead_time_days": int(payload.get("lead_time_days",   0) or 0),
        "supplier":       (payload.get("supplier") or "").strip(),
        "remarks":        (payload.get("remarks")  or "").strip(),
        "updated_at":     datetime.utcnow(),
        **identity,
    }

    await reorder_rules_collection.update_one({"_id": oid, "tenant_id": ctx["tenant_id"]}, {"$set": update})
    return {"message": "Reorder rule updated"}


@router.delete("/reorder-rules/{rule_id}")
async def delete_reorder_rule(rule_id: str, ctx: dict = Depends(get_hq_tenant),
                               _tab: dict = Depends(require_staff_tab("stock.reorderLevel"))):
    try:
        oid = ObjectId(rule_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid rule ID")

    result = await reorder_rules_collection.delete_one({"_id": oid, "tenant_id": ctx["tenant_id"]})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Reorder rule not found")
    return {"message": "Reorder rule deleted"}


# ─────────────────────────────────────────────────────────────────────────────
# STOCK ADJUSTMENTS
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/stock-adjustments")
async def get_stock_adjustments(
    division:   Optional[str] = Query(None),
    section:    Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    warehouse:  Optional[str] = Query(None),
    search:     Optional[str] = Query(None),
    from_date:  Optional[str] = Query(None),
    to_date:    Optional[str] = Query(None),
    ctx:        dict          = Depends(get_any_tenant),
):
    rows = []
    store_id = active_store_id(ctx)
    query = {"tenant_id": ctx["tenant_id"]}
    if store_id:
        query["store_id"] = store_id
    async for doc in stock_adjustments_collection.find(query).sort("created_at", -1):
        rec = {
            "id":         str(doc["_id"]),
            "date":       doc.get("date", ""),
            "warehouse":  doc.get("warehouse", ""),
            "ref_no":     doc.get("ref_no", ""),
            "created_by": doc.get("created_by", ""),
            "note":       doc.get("note", ""),
            "lines":      doc.get("lines", []),
            "created_at": str(doc.get("created_at", "")),
        }
        rows.append(rec)

    if warehouse and warehouse != "All":
        rows = [r for r in rows if r["warehouse"] == warehouse]
    if from_date:
        rows = [r for r in rows if r["date"][:10] >= from_date]
    if to_date:
        rows = [r for r in rows if r["date"][:10] <= to_date]

    if division or section or department or search:
        filtered = []
        s = (search or "").strip().lower()
        for rec in rows:
            match = any(
                ((not division   or l.get("division")   == division)  and
                 (not section    or l.get("section")    == section)   and
                 (not department or l.get("department") == department) and
                 (not s or
                  s in (l.get("product", "") or "").lower() or
                  s in (l.get("sku", "") or "").lower() or
                  s in str(l.get("barcode", "") or "").lower() or
                  s in (rec.get("ref_no", "") or "").lower() or
                  s in (l.get("reason", "") or "").lower()))
                for l in rec["lines"]
            )
            if match:
                filtered.append(rec)
        rows = filtered

    return JSONResponse({"status": "success", "count": len(rows), "data": rows})


@router.post("/stock-adjustments", status_code=201)
async def create_stock_adjustment(
    payload: dict,
    ctx: dict = Depends(get_any_tenant),
    _tab: dict = Depends(require_staff_tab("stock.adjustment")),
):
    tenant_id = ctx["tenant_id"]
    store_id = active_store_id(ctx)
    lines = payload.get("lines", [])
    if not lines:
        raise HTTPException(status_code=400, detail="At least one line is required.")

    clean_lines = []
    for l in lines:
        bc         = (l.get("barcode") or "").strip()
        sku        = (l.get("sku") or "").strip()
        qty_change = int(l.get("qty_change", 0) or 0)
        reason     = (l.get("reason") or "").strip()

        if not (bc or sku):
            continue
        if qty_change == 0:
            continue
        if not reason:
            raise HTTPException(status_code=400, detail=f"Reason is required for SKU '{sku}'.")

        clean_lines.append({
            "sku":        sku,
            "barcode":    bc,
            "product":    (l.get("product") or "").strip(),
            "division":   (l.get("division") or "").strip(),
            "section":    (l.get("section") or "").strip(),
            "department": (l.get("department") or "").strip(),
            "qty_change": qty_change,
            "reason":     reason,
            "remarks":    (l.get("remarks") or "").strip(),
        })

    if not clean_lines:
        raise HTTPException(status_code=400, detail="No valid lines (need SKU/barcode, non-zero qty, reason).")

    warehouse  = (payload.get("warehouse") or "").strip()
    created_by = (payload.get("created_by") or "Admin").strip()

    doc = {
        "date":       payload.get("date", datetime.utcnow().strftime("%Y-%m-%d %H:%M")),
        "warehouse":  warehouse,
        "ref_no":     (payload.get("ref_no") or "").strip(),
        "created_by": created_by,
        "note":       (payload.get("note") or "").strip(),
        "lines":      clean_lines,
        "tenant_id":  tenant_id,
        "store_id":   store_id,
        "store_name": ctx.get("store_name", "") if store_id else "",
        "created_at": datetime.utcnow(),
    }

    result = await stock_adjustments_collection.insert_one(doc)

    # ── Apply each line to inventory_collection ────────────────────────────
    product_master_cache = None
    stock_collection = store_stock_collection if store_id else inventory_collection
    for l in clean_lines:
        bc         = l["barcode"]
        qty_change = l["qty_change"]
        reason     = l["reason"]
        adj_by     = created_by

        if not bc:
            continue

        stock_query = {"barcode": bc, "tenant_id": tenant_id}
        if store_id:
            stock_query["store_id"] = store_id
        stk_doc = await stock_collection.find_one(stock_query)
        if not stk_doc:
            if product_master_cache is None:
                product_master_cache = await build_product_master(tenant_id)
            pm = product_master_cache.get(bc, {})
            initial_qty = 0 if store_id else pm.get("initial_qty", 0)
            await stock_collection.insert_one({
                "barcode":     bc,
                "tenant_id":   tenant_id,
                "store_id":    store_id,
                "store_name":  ctx.get("store_name", "") if store_id else "",
                "stockQty":    initial_qty,
                "rate":        pm.get("cost_price", 0),
                "description": pm.get("product", ""),
                "sku":         pm.get("sku", ""),
                "division":    pm.get("division", ""),
                "section":     pm.get("section", ""),
                "department":  pm.get("department", ""),
                "source":      pm.get("source", "admin"),
                "vendor_name": pm.get("vendor_name", ""),
                "createdAt":   datetime.utcnow(),
            })

        current_qty = float((stk_doc or {}).get("stockQty", 0))
        if current_qty + qty_change < 0:
            raise HTTPException(status_code=400, detail=f"Adjustment would make '{l['product'] or bc}' stock negative.")

        await stock_collection.update_one(
            stock_query,
            {
                "$inc": {"stockQty": qty_change},
                "$push": {
                    "adjustments": {
                        "qty_change": qty_change,
                        "reason":     reason,
                        "adjustedBy": adj_by,
                        "adjustedAt": datetime.utcnow().isoformat(),
                        "ref_no":     doc["ref_no"],
                        "source":     "stock_adjustment",
                    }
                },
            },
            upsert=True,
        )

    return {"message": "Stock adjustment saved and inventory updated.", "id": str(result.inserted_id)}


# ─────────────────────────────────────────────────────────────────────────────
# DAMAGE & RETURN
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/damage-return")
async def get_damage_return(
    type_filter: Optional[str] = Query(None, alias="type"),
    warehouse:   Optional[str] = Query(None),
    division:    Optional[str] = Query(None),
    section:     Optional[str] = Query(None),
    department:  Optional[str] = Query(None),
    search:      Optional[str] = Query(None),
    ctx:         dict          = Depends(get_hq_tenant),
    _tab:        dict          = Depends(require_staff_tab("stock.damagedReturned")),
):
    rows = []
    async for doc in damage_return_collection.find({"tenant_id": ctx["tenant_id"]}).sort("created_at", -1):
        rec = {
            "id":         str(doc["_id"]),
            "type":       doc.get("type", "Damage"),
            "date":       doc.get("date", ""),
            "ref_no":     doc.get("ref_no", ""),
            "created_by": doc.get("created_by", ""),
            "warehouse":  doc.get("warehouse", ""),
            "note":       doc.get("note", ""),
            "status":     doc.get("status", "Completed"),
            "lines":      doc.get("lines", []),
            "created_at": str(doc.get("created_at", "")),
        }
        rows.append(rec)

    if type_filter and type_filter != "All":
        rows = [r for r in rows if r["type"] == type_filter]
    if warehouse and warehouse != "All":
        rows = [r for r in rows if r["warehouse"] == warehouse]

    if division or section or department or search:
        filtered = []
        s = (search or "").strip().lower()
        for rec in rows:
            match = any(
                ((not division   or l.get("division")   == division)  and
                 (not section    or l.get("section")    == section)   and
                 (not department or l.get("department") == department) and
                 (not s or
                  s in (l.get("product", "") or "").lower() or
                  s in (l.get("sku", "") or "").lower() or
                  s in str(l.get("barcode", "") or "").lower() or
                  s in (rec.get("ref_no", "") or "").lower() or
                  s in (l.get("action", "") or "").lower()))
                for l in rec["lines"]
            )
            if match:
                filtered.append(rec)
        rows = filtered

    return JSONResponse({"status": "success", "count": len(rows), "data": rows})


@router.post("/damage-return", status_code=201)
async def create_damage_return(payload: dict, ctx: dict = Depends(get_hq_tenant),
                                _tab: dict = Depends(require_staff_tab("stock.damagedReturned"))):
    tenant_id = ctx["tenant_id"]
    rec_type = (payload.get("type") or "Damage").strip()
    if rec_type not in ("Damage", "Return"):
        raise HTTPException(status_code=400, detail="type must be 'Damage' or 'Return'.")

    lines = payload.get("lines", [])
    if not lines:
        raise HTTPException(status_code=400, detail="At least one line is required.")

    stock_map: dict = {}
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}, {"barcode": 1, "stockQty": 1, "_id": 0}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = float(doc.get("stockQty", 0) or 0)

    clean_lines = []
    for l in lines:
        bc      = (l.get("barcode") or "").strip()
        sku     = (l.get("sku") or "").strip()
        qty     = int(l.get("qty", 0) or 0)
        action  = (l.get("action") or "").strip()

        if not (bc or sku) or qty <= 0:
            continue

        if rec_type == "Damage" and bc:
            available = stock_map.get(bc, 0)
            if qty > available:
                raise HTTPException(
                    status_code=400,
                    detail=f"Damage qty ({qty}) exceeds available stock ({available}) for barcode '{bc}'."
                )

        clean_lines.append({
            "sku":        sku,
            "barcode":    bc,
            "product":    (l.get("product") or "").strip(),
            "division":   (l.get("division") or "").strip(),
            "section":    (l.get("section") or "").strip(),
            "department": (l.get("department") or "").strip(),
            "available":  stock_map.get(bc, 0),
            "qty":        qty,
            "action":     action,
            "remarks":    (l.get("remarks") or "").strip(),
        })

    if not clean_lines:
        raise HTTPException(status_code=400, detail="No valid lines (need SKU/barcode and qty > 0).")

    warehouse  = (payload.get("warehouse") or "").strip()
    created_by = (payload.get("created_by") or "Inventory").strip()
    ref_no     = (payload.get("ref_no") or "").strip()

    doc = {
        "type":       rec_type,
        "date":       payload.get("date", datetime.utcnow().strftime("%Y-%m-%d %H:%M")),
        "ref_no":     ref_no,
        "created_by": created_by,
        "warehouse":  warehouse,
        "note":       (payload.get("note") or "").strip(),
        "status":     "Completed",
        "lines":      clean_lines,
        "tenant_id":  tenant_id,
        "created_at": datetime.utcnow(),
    }

    result = await damage_return_collection.insert_one(doc)

    # ── Update inventory ──────────────────────────────────────────────────────
    for l in clean_lines:
        bc     = l["barcode"]
        qty    = l["qty"]
        action = l["action"]

        if not bc:
            continue

        if rec_type == "Damage":
            qty_change = -qty
        elif rec_type == "Return" and action == "Restock":
            qty_change = qty
        else:
            continue

        await inventory_collection.update_one(
            {"barcode": bc, "tenant_id": tenant_id},
            {
                "$inc": {"stockQty": qty_change},
                "$push": {
                    "adjustments": {
                        "qty_change": qty_change,
                        "reason":     f"{rec_type} - {action}",
                        "adjustedBy": created_by,
                        "adjustedAt": datetime.utcnow().isoformat(),
                        "ref_no":     ref_no,
                        "source":     "damage_return",
                    }
                },
            },
            upsert=True,
        )

    return {"message": f"{rec_type} record saved and inventory updated.", "id": str(result.inserted_id)}


# ─────────────────────────────────────────────────────────────────────────────
# INVENTORY DASHBOARD ROUTE
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/dashboard")
async def get_inventory_dashboard(ctx: dict = Depends(get_hq_tenant),
                                   _tab: dict = Depends(require_staff_tab("dashboard.summary"))):
    """
    Single endpoint that returns all data needed for the inventory dashboard.
    """
    tenant_id = ctx["tenant_id"]
    product_master = await build_product_master(tenant_id)

    stock_map: dict = {}
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = {
                "stockQty":    float(doc.get("stockQty", 0) or 0),
                "rate":        float(doc.get("rate", 0) or 0),
                "source":      doc.get("source", "admin"),
                "vendor_name": doc.get("vendor_name", ""),
                "description": doc.get("description", ""),
                "grn_no":      doc.get("grn_no", ""),
            }

    all_barcodes = set(product_master.keys()) | set(stock_map.keys())

    total_skus     = 0
    total_value    = 0.0
    in_stock_count = 0
    low_stock_count= 0
    out_stock_count= 0
    division_map: dict = {}
    source_breakdown = {"admin": 0, "vendor": 0, "grn": 0}
    low_stock_items  = []
    out_stock_items  = []
    top_items        = []

    for bc in all_barcodes:
        pm  = product_master.get(bc, {})
        stk = stock_map.get(bc, {})

        if pm.get("source") == "vendor" and bc not in stock_map:
            continue

        qty  = stk.get("stockQty", pm.get("initial_qty", 0)) if bc in stock_map else pm.get("initial_qty", 0)
        rate = stk.get("rate", 0) if bc in stock_map else pm.get("cost_price", 0)
        if rate == 0:
            rate = pm.get("cost_price", 0)

        value       = qty * rate
        source      = pm.get("source") or stk.get("source") or "admin"
        division    = pm.get("division") or "Unclassified"
        product_name= pm.get("product") or stk.get("description") or bc

        total_skus  += 1
        total_value += value

        s = stock_status(qty)["label"]
        if s == "In Stock":    in_stock_count  += 1
        elif s == "Low Stock": low_stock_count += 1
        else:                  out_stock_count += 1

        src_key = source if source in source_breakdown else "admin"
        source_breakdown[src_key] = source_breakdown.get(src_key, 0) + 1

        if division not in division_map:
            division_map[division] = {"count": 0, "value": 0.0, "in_stock": 0, "low_stock": 0, "out_of_stock": 0}
        division_map[division]["count"]   += 1
        division_map[division]["value"]   += value
        if s == "In Stock":    division_map[division]["in_stock"]   += 1
        elif s == "Low Stock": division_map[division]["low_stock"]  += 1
        else:                  division_map[division]["out_of_stock"] += 1

        if 0 < qty <= 20:
            low_stock_items.append({
                "barcode":  bc,
                "sku":      pm.get("sku", ""),
                "product":  product_name,
                "division": division,
                "qty":      round(qty, 2),
                "value":    round(value, 2),
                "source":   source,
            })

        if qty <= 0:
            out_stock_items.append({
                "barcode":  bc,
                "sku":      pm.get("sku", ""),
                "product":  product_name,
                "division": division,
                "source":   source,
            })

        top_items.append({
            "barcode":  bc,
            "sku":      pm.get("sku", ""),
            "product":  product_name,
            "division": division,
            "qty":      round(qty, 2),
            "rate":     round(rate, 2),
            "value":    round(value, 2),
            "source":   source,
        })

    low_stock_items.sort(key=lambda x: x["qty"])
    out_stock_items = out_stock_items[:20]
    top_items       = sorted(top_items, key=lambda x: x["value"], reverse=True)[:10]

    division_chart = sorted(
        [{"division": k, **v, "value": round(v["value"], 2)} for k, v in division_map.items()],
        key=lambda x: x["value"],
        reverse=True
    )[:10]

    now         = datetime.utcnow()
    month_start = datetime(now.year, now.month, 1)

    grn_this_month = await grn_collection.count_documents({
        "status": "Posted",
        "tenant_id": tenant_id,
        "createdAt": {"$gte": month_start},
    })

    adj_this_month = await stock_adjustments_collection.count_documents({
        "tenant_id": tenant_id,
        "created_at": {"$gte": month_start},
    })

    dmg_this_month = await damage_return_collection.count_documents({
        "tenant_id": tenant_id,
        "created_at": {"$gte": month_start},
    })

    recent_movements = []

    async for grn in grn_collection.find({"status": "Posted", "tenant_id": tenant_id}).sort("createdAt", -1).limit(6):
        recent_movements.append({
            "date":     str(grn.get("grnDate") or "")[:10],
            "type":     "GRN",
            "ref":      grn.get("grnNo", ""),
            "vendor":   grn.get("vendorName", ""),
            "qty":      round(float(grn.get("totalInwardQty", 0) or 0), 2),
            "value":    round(float(grn.get("totalAmount", 0) or 0), 2),
            "color":    "green",
        })

    async for adj in stock_adjustments_collection.find({"tenant_id": tenant_id}).sort("created_at", -1).limit(4):
        net = sum(int(l.get("qty_change", 0) or 0) for l in adj.get("lines", []))
        recent_movements.append({
            "date":   str(adj.get("date") or "")[:10],
            "type":   "Adjustment",
            "ref":    adj.get("ref_no", ""),
            "vendor": adj.get("note", ""),
            "qty":    net,
            "value":  0,
            "color":  "amber",
        })

    async for dr in damage_return_collection.find({"tenant_id": tenant_id}).sort("created_at", -1).limit(4):
        total_qty = sum(int(l.get("qty", 0) or 0) for l in dr.get("lines", []))
        recent_movements.append({
            "date":   str(dr.get("date") or "")[:10],
            "type":   dr.get("type", "Damage"),
            "ref":    dr.get("ref_no", ""),
            "vendor": dr.get("note", ""),
            "qty":    -total_qty if dr.get("type") == "Damage" else total_qty,
            "value":  0,
            "color":  "red" if dr.get("type") == "Damage" else "blue",
        })

    recent_movements.sort(key=lambda x: x["date"], reverse=True)
    recent_movements = recent_movements[:12]

    # Per-store on-hand. Everything above is the central / HQ warehouse
    # (inventory_collection). A multi-store tenant also holds stock in each
    # store's own ledger (store_stock_collection) — roll that up per store so
    # the Overview can show a "Stock by store" strip. A single-store tenant
    # (or one whose stores hold nothing yet) just gets an empty list; no
    # other number on this dashboard changes.
    store_map: dict = {}
    async for doc in store_stock_collection.find({"tenant_id": tenant_id}):
        bc = (doc.get("barcode") or "").strip()
        if not bc:
            continue
        sname = doc.get("store_name") or "Store"
        pm    = product_master.get(bc, {})
        qty   = float(doc.get("stockQty", 0) or 0)
        rate  = float(doc.get("rate", 0) or 0) or pm.get("cost_price", 0)
        row   = store_map.setdefault(sname, {
            "store": sname, "store_id": doc.get("store_id", ""),
            "skus": 0, "qty": 0.0, "value": 0.0,
            "in_stock": 0, "low_stock": 0, "out_of_stock": 0,
        })
        st = stock_status(qty)["label"]
        row["skus"]  += 1
        row["qty"]   += qty
        row["value"] += qty * rate
        if st == "In Stock":    row["in_stock"]     += 1
        elif st == "Low Stock": row["low_stock"]    += 1
        else:                   row["out_of_stock"] += 1
    store_stock_breakdown = sorted(
        ({**r, "qty": round(r["qty"], 2), "value": round(r["value"], 2)} for r in store_map.values()),
        key=lambda x: x["value"], reverse=True,
    )

    return JSONResponse({
        "status": "success",
        "data": {
            "kpis": {
                "total_skus":       total_skus,
                "total_value":      round(total_value, 2),
                "in_stock":         in_stock_count,
                "low_stock":        low_stock_count,
                "out_of_stock":     out_stock_count,
                "grn_this_month":   grn_this_month,
                "adj_this_month":   adj_this_month,
                "dmg_this_month":   dmg_this_month,
            },
            "division_chart":    division_chart,
            "source_breakdown":  source_breakdown,
            "store_stock":       store_stock_breakdown,
            "low_stock_items":   low_stock_items[:10],
            "out_stock_items":   out_stock_items[:10],
            "top_value_items":   top_items,
            "recent_movements":  recent_movements,
        },
    })


# ─────────────────────────────────────────────────────────────────────────────
# EXPIRY & AGING ITEMS ROUTE
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/expiry-aging")
async def get_expiry_aging(
    search:     Optional[str] = Query(None),
    status:     Optional[str] = Query(None),   # "Expired" | "Expiring Soon" | "OK"
    min_aging:  Optional[int] = Query(None),   # filter rows with aging >= this value
    ctx:        dict          = Depends(get_hq_tenant),
    _tab:       dict          = Depends(require_staff_tab("dashboard.aging")),
):
    """
    Returns all GRN items that have an expiryDate set.
    Aging = days since the GRN was posted (grnDate → today).
    Deduplicates by barcode+batch — keeps the most recent GRN entry.
    """
    tenant_id = ctx["tenant_id"]
    today = datetime.utcnow().date()

    stock_map: dict = {}
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}, {"barcode": 1, "stockQty": 1, "_id": 0}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = float(doc.get("stockQty", 0) or 0)

    product_master = await build_product_master(tenant_id)

    seen: dict = {}

    async for grn in grn_collection.find({"status": "Posted", "tenant_id": tenant_id}):
        grn_no   = grn.get("grnNo", "")
        grn_date = (grn.get("grnDate") or "")[:10]
        vendor   = grn.get("vendorName", "")

        try:
            grn_dt    = datetime.strptime(grn_date, "%Y-%m-%d").date()
            aging_days = (today - grn_dt).days
        except Exception:
            aging_days = 0

        for item in grn.get("items", []):
            expiry_raw = (item.get("expiryDate") or "").strip()
            if not expiry_raw or expiry_raw in ("null", "None", ""):
                continue

            bc       = (item.get("barcode") or "").strip()
            batch_no = (item.get("batchNo") or "").strip() or "—"
            key      = (bc, batch_no)

            if key in seen and seen[key]["grn_date"] >= grn_date:
                continue

            pm           = product_master.get(bc, {})
            current_stock = stock_map.get(bc, 0)

            seen[key] = {
                "sku":           pm.get("sku", ""),
                "barcode":       bc,
                "item":          pm.get("product") or item.get("description", bc) or bc,
                "division":      pm.get("division", ""),
                "section":       pm.get("section", ""),
                "department":    pm.get("department", ""),
                "batch":         batch_no,
                "expiry":        expiry_raw[:10],
                "grn_no":        grn_no,
                "grn_date":      grn_date,
                "vendor":        vendor,
                "current_stock": round(current_stock, 2),
                "aging_days":    aging_days,
            }

    rows = []
    for entry in seen.values():
        expiry_str = entry["expiry"]
        try:
            exp_date   = datetime.strptime(expiry_str, "%Y-%m-%d").date()
            days_left  = (exp_date - today).days
        except Exception:
            days_left  = 9999

        if days_left <= 0:
            expiry_status = "Expired"
        elif days_left <= 30:
            expiry_status = "Expiring Soon"
        else:
            expiry_status = "OK"

        rows.append({
            **entry,
            "days_left":     days_left if days_left >= 0 else 0,
            "expiry_status": expiry_status,
        })

    if status and status != "All":
        rows = [r for r in rows if r["expiry_status"] == status]

    if min_aging is not None:
        rows = [r for r in rows if r["aging_days"] >= min_aging]

    if search:
        s = search.strip().lower()
        rows = [
            r for r in rows
            if s in r["item"].lower()
            or s in r["sku"].lower()
            or s in r["barcode"].lower()
            or s in r["batch"].lower()
            or s in r["grn_no"].lower()
            or s in (r["vendor"] or "").lower()
        ]

    status_order = {"Expired": 0, "Expiring Soon": 1, "OK": 2}
    rows.sort(key=lambda r: (status_order.get(r["expiry_status"], 3), r["days_left"]))

    summary = {
        "total":        len(rows),
        "expired":      sum(1 for r in rows if r["expiry_status"] == "Expired"),
        "expiring_soon":sum(1 for r in rows if r["expiry_status"] == "Expiring Soon"),
        "ok":           sum(1 for r in rows if r["expiry_status"] == "OK"),
        "aging_90_plus":sum(1 for r in rows if r["aging_days"] >= 90),
        "aging_120_plus":sum(1 for r in rows if r["aging_days"] >= 120),
    }

    return JSONResponse({
        "status":  "success",
        "count":   len(rows),
        "summary": summary,
        "data":    rows,
    })


# ─────────────────────────────────────────────
# GET /inventory/item-aging
# ─────────────────────────────────────────────

def _parse_category6_receipt_date(category6: str) -> Optional[str]:
    """category6 ("Ageing") on bulk-imported garment stock is a receipt
    month/year label like "09/25" (Sep 2025) — not a calendar expiry date.
    Returns the 1st of that month as "YYYY-MM-DD", or None if unparseable."""
    raw = (category6 or "").strip()
    if not raw or "/" not in raw:
        return None
    try:
        month_str, year_str = raw.split("/", 1)
        month = int(month_str)
        year = int(year_str)
        year += 2000 if year < 100 else 0
        if not (1 <= month <= 12):
            return None
        return datetime(year, month, 1).strftime("%Y-%m-%d")
    except Exception:
        return None


async def _category6_receipt_date_map(tenant_id: str) -> dict:
    """barcode -> most-recently-updated category6-derived receipt date, from
    the Citimart Data Hub's staged snapshot (the only place this field is
    kept — it's never copied onto the live inventory/store_stock docs)."""
    out: dict = {}
    latest_seen: dict = {}
    async for doc in citimart_stock_snapshot_collection.find(
        {"tenant_id": tenant_id, "category6": {"$exists": True, "$ne": ""}},
        {"barcode": 1, "category6": 1, "updated_at": 1, "_id": 0},
    ):
        bc = (doc.get("barcode") or "").strip()
        if not bc:
            continue
        updated_at = doc.get("updated_at")
        if bc in latest_seen and updated_at and latest_seen[bc] and updated_at <= latest_seen[bc]:
            continue
        parsed = _parse_category6_receipt_date(doc.get("category6"))
        if not parsed:
            continue
        out[bc] = parsed
        latest_seen[bc] = updated_at


    return out


@router.get("/item-aging")
async def get_item_aging(
    division:   Optional[str] = Query(None),
    section:    Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    bucket:     Optional[str] = Query(None),   # "0-30" | "31-60" | "61-90" | "90+"
    search:     Optional[str] = Query(None),
    ctx:        dict          = Depends(get_hq_tenant),
    _tab:       dict          = Depends(require_staff_tab("reports.itemAging")),
):
    """
    Ages every currently-stocked item by days since it was received —
    "received" means, in priority order: (1) its most recent Posted GRN
    receipt, (2) for garments that arrived via the Citimart Data Hub bulk
    import rather than a GRN, the receipt month/year recorded on that
    import ("category6"/Ageing), (3) the live stock record's own createdAt
    as a last resort. This keeps one continuous aging number regardless of
    which intake path brought the stock in — a walk-in/admin item with none
    of these reports as "Unknown" rather than a fabricated age. Buckets into
    0-30 / 31-60 / 61-90 / 90+ days.
    """
    tenant_id = ctx["tenant_id"]
    today = datetime.utcnow().date()
    product_master = await build_product_master(tenant_id)

    grn_date_map: dict = {}
    design_no_date_map: dict = {}
    async for grn in grn_collection.find(
        {"status": "Posted", "tenant_id": tenant_id},
        {"grnDate": 1, "items.barcode": 1, "items.design_no": 1, "_id": 0}
    ).batch_size(5000):
        grn_date = (grn.get("grnDate") or "")[:10]
        if not grn_date:
            continue
        for item in grn.get("items", []):
            bc = (item.get("barcode") or "").strip()
            if bc:
                existing = grn_date_map.get(bc, "")
                if grn_date > existing:
                    grn_date_map[bc] = grn_date
            dno = (item.get("design_no") or "").strip()
            if dno:
                existing = design_no_date_map.get(dno, "")
                if grn_date > existing:
                    design_no_date_map[dno] = grn_date

    category6_date_map = await _category6_receipt_date_map(tenant_id)

    rows = []
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        qty = float(doc.get("stockQty", 0) or 0)
        if not bc or qty <= 0:
            continue
        pm = product_master.get(bc, {})
        rate = float(doc.get("rate", 0) or 0) or pm.get("cost_price", 0)

        source = "grn"
        received_date = _grn_date_for(grn_date_map, bc, design_no_date_map, pm.get("design_no", ""))
        if not received_date:
            received_date = category6_date_map.get(bc, "")
            if received_date:
                source = "category6"
        if not received_date:
            created_at = doc.get("createdAt")
            if isinstance(created_at, datetime):
                received_date = created_at.strftime("%Y-%m-%d")
                source = "created_at"
        grn_date = received_date  # kept as the existing response field name

        aging_days = None
        if received_date:
            try:
                aging_days = (today - datetime.strptime(received_date, "%Y-%m-%d").date()).days
            except ValueError:
                aging_days = None
                source = "unknown"
        else:
            source = "unknown"

        if aging_days is None:
            row_bucket = "Unknown"
        elif aging_days <= 30:
            row_bucket = "0-30"
        elif aging_days <= 60:
            row_bucket = "31-60"
        elif aging_days <= 90:
            row_bucket = "61-90"
        else:
            row_bucket = "90+"

        rows.append({
            "barcode":     bc,
            "sku":         pm.get("sku", ""),
            "item":        pm.get("product") or doc.get("description", "") or bc,
            "division":    pm.get("division") or doc.get("division", ""),
            "section":     pm.get("section") or doc.get("section", ""),
            "department":  pm.get("department") or doc.get("department", ""),
            "vendor_name": pm.get("vendor_name") or doc.get("vendor_name", ""),
            "grn_no":      pm.get("grn_no") or doc.get("grn_no", ""),
            "grn_date":    grn_date,
            "received_date_source": source,  # "grn" | "category6" | "created_at" | "unknown"
            "qty":         round(qty, 2),
            "rate":        round(rate, 2),
            "value":       round(qty * rate, 2),
            "aging_days":  aging_days if aging_days is not None else 0,
            "bucket":      row_bucket,
        })

    if division:
        rows = [r for r in rows if r["division"] == division]
    if section:
        rows = [r for r in rows if r["section"] == section]
    if department:
        rows = [r for r in rows if r["department"] == department]
    if bucket and bucket != "All":
        rows = [r for r in rows if r["bucket"] == bucket]
    if search:
        s = search.strip().lower()
        rows = [r for r in rows if s in r["item"].lower() or s in r["sku"].lower() or s in r["barcode"].lower()]

    rows.sort(key=lambda r: r["aging_days"], reverse=True)

    bucket_order = ["0-30", "31-60", "61-90", "90+", "Unknown"]
    bucket_summary = []
    for b in bucket_order:
        bucket_rows = [r for r in rows if r["bucket"] == b]
        if not bucket_rows:
            continue
        bucket_summary.append({
            "bucket": b,
            "count":  len(bucket_rows),
            "qty":    round(sum(r["qty"] for r in bucket_rows), 2),
            "value":  round(sum(r["value"] for r in bucket_rows), 2),
        })

    summary = {
        "total_items": len(rows),
        "total_qty":   round(sum(r["qty"] for r in rows), 2),
        "total_value": round(sum(r["value"] for r in rows), 2),
        "buckets":     bucket_summary,
    }

    return JSONResponse({"status": "success", "count": len(rows), "summary": summary, "data": rows})


# ─────────────────────────────────────────────
# GET /inventory/stock-valuation
# ─────────────────────────────────────────────

@router.get("/stock-valuation")
async def get_stock_valuation(
    division:   Optional[str] = Query(None),
    section:    Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    warehouse:  Optional[str] = Query(None),
    search:     Optional[str] = Query(None),
    ctx:        dict          = Depends(get_hq_tenant),
    _tab:       dict          = Depends(require_staff_tab("reports.valuation")),
):
    """
    Stock value = stockQty × cost rate, combined across central inventory
    ("Main Warehouse") and every store's local stock, so HQ sees the full
    picture across every warehouse a multi-store tenant has.
    """
    tenant_id = ctx["tenant_id"]
    product_master = await build_product_master(tenant_id)

    rows = []
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        qty = float(doc.get("stockQty", 0) or 0)
        if not bc or qty <= 0:
            continue
        pm = product_master.get(bc, {})
        rate = float(doc.get("rate", 0) or 0) or pm.get("cost_price", 0)
        rows.append({
            "barcode":    bc,
            "sku":        pm.get("sku", ""),
            "item":       pm.get("product") or doc.get("description", "") or bc,
            "division":   pm.get("division") or doc.get("division", ""),
            "section":    pm.get("section") or doc.get("section", ""),
            "department": pm.get("department") or doc.get("department", ""),
            "warehouse":  "Main Warehouse",
            "qty":        round(qty, 2),
            "rate":       round(rate, 2),
            "value":      round(qty * rate, 2),
        })

    async for doc in store_stock_collection.find({"tenant_id": tenant_id}):
        bc = (doc.get("barcode") or "").strip()
        qty = float(doc.get("stockQty", 0) or 0)
        if not bc or qty <= 0:
            continue
        pm = product_master.get(bc, {})
        rate = float(doc.get("rate", 0) or 0) or pm.get("cost_price", 0)
        rows.append({
            "barcode":    bc,
            "sku":        pm.get("sku", ""),
            "item":       pm.get("product") or doc.get("description", "") or bc,
            "division":   pm.get("division") or doc.get("division", ""),
            "section":    pm.get("section") or doc.get("section", ""),
            "department": pm.get("department") or doc.get("department", ""),
            "warehouse":  doc.get("store_name") or "Store",
            "qty":        round(qty, 2),
            "rate":       round(rate, 2),
            "value":      round(qty * rate, 2),
        })

    if division:
        rows = [r for r in rows if r["division"] == division]
    if section:
        rows = [r for r in rows if r["section"] == section]
    if department:
        rows = [r for r in rows if r["department"] == department]
    if warehouse and warehouse != "All":
        rows = [r for r in rows if r["warehouse"] == warehouse]
    if search:
        s = search.strip().lower()
        rows = [r for r in rows if s in r["item"].lower() or s in r["sku"].lower() or s in r["barcode"].lower()]

    rows.sort(key=lambda r: r["value"], reverse=True)

    by_warehouse: dict = {}
    by_division: dict = {}
    for r in rows:
        wkey = r["warehouse"]
        w = by_warehouse.setdefault(wkey, {"warehouse": wkey, "qty": 0.0, "value": 0.0})
        w["qty"] += r["qty"]; w["value"] += r["value"]
        dkey = r["division"] or "Unclassified"
        d = by_division.setdefault(dkey, {"division": dkey, "qty": 0.0, "value": 0.0})
        d["qty"] += r["qty"]; d["value"] += r["value"]

    summary = {
        "total_items":  len(rows),
        "total_qty":    round(sum(r["qty"] for r in rows), 2),
        "total_value":  round(sum(r["value"] for r in rows), 2),
        "by_warehouse": [{**w, "qty": round(w["qty"], 2), "value": round(w["value"], 2)} for w in sorted(by_warehouse.values(), key=lambda x: -x["value"])],
        "by_division":  [{**d, "qty": round(d["qty"], 2), "value": round(d["value"], 2)} for d in sorted(by_division.values(), key=lambda x: -x["value"])],
    }

    return JSONResponse({"status": "success", "count": len(rows), "summary": summary, "data": rows})


def _num(v) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


# ─────────────────────────────────────────────
# GET /inventory/hierarchy-sales-report
# ─────────────────────────────────────────────

@router.get("/hierarchy-sales-report")
async def get_hierarchy_sales_report(
    as_on_date: str = Query(..., description="YYYY-MM-DD — qty left is reconstructed as it stood at the end of this date"),
    date_from:  str = Query(..., description="YYYY-MM-DD — start of the sales window (inclusive)"),
    date_to:    str = Query(..., description="YYYY-MM-DD — end of the sales window (inclusive)"),
    store_id:   Optional[str] = Query(None, description="One store's own figures; omit for the all-store HQ rollup"),
    division:   Optional[str] = Query(None),
    section:    Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    ctx:        dict          = Depends(get_any_tenant),
):
    """One division -> section -> department tree with, per item: RSP
    (catalogue mrp), qty sold and net sale (sale+return netted, bill-level
    discounts prorated in -- same convention _compute_design_performance in
    forecast_analytics_routes.py already uses) over [date_from, date_to],
    and qty left as reconstructed by /stock-as-on's own ledger math as of
    as_on_date. Three separate existing building blocks stitched into one
    rollup; none of their own math is duplicated or changed.

    store_id scopes qty_left (and its ledger reconstruction) to that one
    store's own stock. Omitted, qty_left reads central/Main Warehouse
    stock only -- the same scope /stock-as-on itself already uses for
    its HQ view, not a multi-store sum. qty_sold/net_sale, however, DO
    roll up across every store when store_id is omitted (sales_collection
    has no warehouse split the way stock does), so an HQ view with no
    store picked shows company-wide sales against Main Warehouse's own
    stock -- pick a store to see that one store's full, matched picture.
    """
    tenant_id = ctx["tenant_id"]
    scoped_store_id = store_id or active_store_id(ctx)
    product_master = await build_product_master(tenant_id)

    # ── qty left, as of as_on_date (same ledger-reconstruction as /stock-as-on) ──
    stock_map: Dict[str, dict] = {}
    stock_source = store_stock_collection if scoped_store_id else inventory_collection
    stock_query = {"tenant_id": tenant_id}
    if scoped_store_id:
        stock_query["store_id"] = scoped_store_id
    async for doc in stock_source.find(stock_query).batch_size(5000):
        bc = (doc.get("barcode") or "").strip()
        if bc:
            stock_map[bc] = {"stockQty": _num(doc.get("stockQty"))}

    # Only movements after as_on_date matter below -- same lifetime-ledger
    # fix as /stock-as-on.
    ledger_rows = await _collect_ledger_rows(tenant_id, scoped_store_id, ctx, product_master, since=as_on_date)
    net_after: Dict[str, float] = {}
    for r in ledger_rows:
        if r["date"] > as_on_date:
            net_after[r["barcode"]] = net_after.get(r["barcode"], 0.0) + (r["in_qty"] - r["out_qty"])

    # ── qty sold + net sale over [date_from, date_to] ───────────────────────
    # Pushed the date range down into the query itself -- this used to fetch
    # every sale/return the tenant has EVER recorded and filter the window in
    # Python, which only got slower the longer the tenant had been live.
    range_start = datetime.strptime(date_from, "%Y-%m-%d")
    range_end = datetime.strptime(date_to, "%Y-%m-%d") + timedelta(days=1)
    sales_query: Dict[str, Any] = {
        "tenant_id": tenant_id, "type": {"$in": ["sale", "return"]},
        "created_at": {"$gte": range_start, "$lt": range_end},
    }
    if scoped_store_id:
        sales_query["store_id"] = scoped_store_id
    qty_sold: Dict[str, float] = {}
    net_sale: Dict[str, float] = {}
    cursor = sales_collection.find(sales_query, {"type": 1, "created_at": 1, "items": 1, "summary": 1, "store_id": 1}).batch_size(5000)
    async for sale in cursor:
        created_at = sale.get("created_at")
        if not isinstance(created_at, datetime):
            continue
        sign = -1.0 if sale.get("type") == "return" else 1.0
        bill_summary = sale.get("summary") or {}
        bill_gross = _num(bill_summary.get("total_sale"))
        bill_net = _num(bill_summary.get("net_payable"))
        bill_discount_ratio = (bill_net / bill_gross) if bill_gross > 0 else 1.0
        for item in sale.get("items") or []:
            qty = abs(_num(item.get("qty") or item.get("quantity")))
            if qty <= 0:
                continue
            bc = str(item.get("barcode") or "").strip()
            if not bc:
                continue
            net_raw = item.get("net_amount", item.get("netAmount"))
            if net_raw not in (None, ""):
                net = max(0.0, _num(net_raw))
            else:
                gross_line = abs(_num(item.get("total"))) or qty * _num(item.get("price"))
                net = gross_line * bill_discount_ratio
            qty_sold[bc] = qty_sold.get(bc, 0.0) + sign * qty
            net_sale[bc] = net_sale.get(bc, 0.0) + sign * net

    all_barcodes = set(product_master.keys()) | set(stock_map.keys()) | set(net_after.keys()) | set(qty_sold.keys())

    items = []
    for bc in all_barcodes:
        pm = product_master.get(bc, {})
        stk = stock_map.get(bc, {})
        current_qty = stk["stockQty"] if bc in stock_map else pm.get("initial_qty", 0)
        qty_left = round(current_qty - net_after.get(bc, 0.0), 3)
        division_v = pm.get("division", "")
        section_v = pm.get("section", "")
        department_v = pm.get("department", "")
        if division and division_v != division:
            continue
        if section and section_v != section:
            continue
        if department and department_v != department:
            continue
        items.append({
            "barcode": bc, "product": pm.get("product") or bc, "sku": pm.get("sku", ""),
            "division": division_v or "Unclassified", "section": section_v or "Unclassified", "department": department_v or "Unclassified",
            "rsp": round(pm.get("mrp", 0), 2),
            "qty_sold": round(qty_sold.get(bc, 0.0), 3),
            "net_sale": round(net_sale.get(bc, 0.0), 2),
            "qty_left": qty_left,
        })

    # ── roll up division -> section -> department ───────────────────────────
    tree: Dict[str, dict] = {}

    def _bucket(total: dict) -> None:
        total["qty_sold"] = 0.0
        total["net_sale"] = 0.0
        total["qty_left"] = 0.0

    for it in items:
        d = tree.setdefault(it["division"], {"division": it["division"], "sections": {}})
        _bucket(d) if "qty_sold" not in d else None
        s = d["sections"].setdefault(it["section"], {"section": it["section"], "departments": {}})
        _bucket(s) if "qty_sold" not in s else None
        dept = s["departments"].setdefault(it["department"], {"department": it["department"], "items": []})
        _bucket(dept) if "qty_sold" not in dept else None
        dept["items"].append(it)
        for bucket in (d, s, dept):
            bucket["qty_sold"] += it["qty_sold"]
            bucket["net_sale"] += it["net_sale"]
            bucket["qty_left"] += it["qty_left"]

    def _finalize(bucket: dict) -> dict:
        bucket["qty_sold"] = round(bucket["qty_sold"], 3)
        bucket["net_sale"] = round(bucket["net_sale"], 2)
        bucket["qty_left"] = round(bucket["qty_left"], 3)
        return bucket

    division_rows = []
    for d in sorted(tree.values(), key=lambda x: x["division"]):
        section_rows = []
        for s in sorted(d["sections"].values(), key=lambda x: x["section"]):
            dept_rows = []
            for dept in sorted(s["departments"].values(), key=lambda x: x["department"]):
                dept["items"].sort(key=lambda x: x["product"].lower())
                dept_rows.append(_finalize(dept))
            s["departments"] = dept_rows
            section_rows.append(_finalize(s))
        d["sections"] = section_rows
        division_rows.append(_finalize(d))

    summary = {
        "divisions": len(division_rows),
        "items": len(items),
        "total_qty_sold": round(sum(it["qty_sold"] for it in items), 3),
        "total_net_sale": round(sum(it["net_sale"] for it in items), 2),
        "total_qty_left": round(sum(it["qty_left"] for it in items), 3),
    }

    return JSONResponse({
        "status": "success", "as_on_date": as_on_date, "date_from": date_from, "date_to": date_to,
        "store_id": scoped_store_id or "", "summary": summary, "data": division_rows,
    })


# ─────────────────────────────────────────────
# GET /inventory/warehouse-stock
# ─────────────────────────────────────────────

@router.get("/warehouse-stock")
async def get_warehouse_stock(
    warehouse: Optional[str] = Query(None),
    search:    Optional[str] = Query(None),
    ctx:       dict          = Depends(get_hq_tenant),
    _tab:      dict          = Depends(require_staff_tab("reports.warehouseWise")),
):
    """
    Current stock quantity per item, broken down by warehouse/store.
    Central inventory (inventory_collection) shows as "Main Warehouse";
    each store's own stock (store_stock_collection) shows under its real
    store name. Single-store tenants will simply see one warehouse here.
    """
    tenant_id = ctx["tenant_id"]
    product_master = await build_product_master(tenant_id)

    reorder_map: dict = {}
    async for rule in reorder_rules_collection.find({"tenant_id": tenant_id}, {"barcode": 1, "reorder_level": 1, "_id": 0}).batch_size(5000):
        bc = (rule.get("barcode") or "").strip()
        if bc:
            reorder_map[bc] = float(rule.get("reorder_level", 0) or 0)

    rows = []
    # is_master rows are a derived rollup of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- their stockQty
    # mirrors the SUM of the variants, so counting them here on top of the
    # variants themselves double-counts both quantity and value.
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).batch_size(10000):
        bc = (doc.get("barcode") or "").strip()
        if not bc:
            continue
        pm = product_master.get(bc, {})
        qty = float(doc.get("stockQty", 0) or 0)
        rows.append({
            "barcode":       bc,
            "sku":           pm.get("sku", ""),
            "item":          pm.get("product") or doc.get("description", "") or bc,
            "division":      pm.get("division") or doc.get("division", ""),
            "warehouse":     "Main Warehouse",
            "qty":           round(qty, 2),
            "reorder_level": reorder_map.get(bc),
            "status":        stock_status(qty)["label"],
        })

    async for doc in store_stock_collection.find({"tenant_id": tenant_id}).batch_size(5000):
        bc = (doc.get("barcode") or "").strip()
        if not bc:
            continue
        pm = product_master.get(bc, {})
        qty = float(doc.get("stockQty", 0) or 0)
        rows.append({
            "barcode":       bc,
            "sku":           pm.get("sku", ""),
            "item":          pm.get("product") or doc.get("description", "") or bc,
            "division":      pm.get("division") or "",
            "warehouse":     doc.get("store_name") or "Store",
            "qty":           round(qty, 2),
            "reorder_level": reorder_map.get(bc),
            "status":        stock_status(qty)["label"],
        })

    warehouses = sorted({r["warehouse"] for r in rows})

    if warehouse and warehouse != "All":
        rows = [r for r in rows if r["warehouse"] == warehouse]
    if search:
        s = search.strip().lower()
        rows = [r for r in rows if s in r["item"].lower() or s in r["sku"].lower() or s in r["barcode"].lower()]

    rows.sort(key=lambda r: (r["warehouse"], -r["qty"]))

    by_warehouse: dict = {}
    for r in rows:
        w = by_warehouse.setdefault(r["warehouse"], {"warehouse": r["warehouse"], "items": 0, "qty": 0.0, "low_stock": 0, "out_of_stock": 0})
        w["items"] += 1
        w["qty"] += r["qty"]
        if r["status"] == "Low Stock":
            w["low_stock"] += 1
        if r["status"] == "Out of Stock":
            w["out_of_stock"] += 1

    summary = {
        "warehouses":   warehouses,
        "by_warehouse": [{**w, "qty": round(w["qty"], 2)} for w in by_warehouse.values()],
    }

    return JSONResponse({"status": "success", "count": len(rows), "summary": summary, "data": rows})


# ─────────────────────────────────────────────
# GET /inventory/daily-stock-movement
# ─────────────────────────────────────────────

@router.get("/daily-stock-movement")
async def get_daily_stock_movement(
    warehouse: Optional[str] = Query(None),
    from_date: Optional[str] = Query(None),
    to_date:   Optional[str] = Query(None),
    search:    Optional[str] = Query(None),
    ctx:       dict          = Depends(get_any_tenant),
    _tab:      dict          = Depends(require_staff_tab("reports.dailyMovement")),
):
    """
    Same underlying events as /stock-ledger (GRN in/out + adjustments),
    grouped by date into a daily in/out/net time series plus the raw
    transaction rows for a detail table.
    """
    tenant_id = ctx["tenant_id"]
    store_id = active_store_id(ctx)
    product_master = await build_product_master(tenant_id)
    rows = await _collect_ledger_rows(tenant_id, store_id, ctx, product_master, since=from_date)

    if warehouse and warehouse != "All":
        rows = [r for r in rows if r["warehouse"] == warehouse]
    if from_date:
        rows = [r for r in rows if r["date"] >= from_date]
    if to_date:
        rows = [r for r in rows if r["date"] <= to_date]
    if search:
        s = search.strip().lower()
        rows = [
            r for r in rows
            if s in r["product"].lower() or s in r["sku"].lower() or s in r["barcode"].lower() or s in r["doc_no"].lower()
        ]

    rows.sort(key=lambda r: r["date"], reverse=True)

    by_date: dict = {}
    for r in rows:
        d = by_date.setdefault(r["date"], {"date": r["date"], "in_qty": 0.0, "out_qty": 0.0, "in_value": 0.0, "out_value": 0.0, "transactions": 0})
        d["in_qty"] += r["in_qty"]; d["out_qty"] += r["out_qty"]
        d["in_value"] += r["value"] if r["in_qty"] > 0 else 0
        d["out_value"] += r["value"] if r["out_qty"] > 0 else 0
        d["transactions"] += 1

    daily = sorted(
        [{**d, "in_qty": round(d["in_qty"], 2), "out_qty": round(d["out_qty"], 2),
          "in_value": round(d["in_value"], 2), "out_value": round(d["out_value"], 2),
          "net_qty": round(d["in_qty"] - d["out_qty"], 2)} for d in by_date.values()],
        key=lambda x: x["date"],
    )

    summary = {
        "total_in_qty":  round(sum(r["in_qty"] for r in rows), 2),
        "total_out_qty": round(sum(r["out_qty"] for r in rows), 2),
        "total_in_value": round(sum(r["value"] for r in rows if r["in_qty"] > 0), 2),
        "total_out_value": round(sum(r["value"] for r in rows if r["out_qty"] > 0), 2),
        "daily": daily,
    }

    return JSONResponse({"status": "success", "count": len(rows), "summary": summary, "data": rows})

