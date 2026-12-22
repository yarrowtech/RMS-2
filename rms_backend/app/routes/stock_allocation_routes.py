

# stock_allocation_routes.py — FIXED
# Change: allocate_stock() now DEDUCTS stockQty from central inventory
# instead of just incrementing "allocated" field.
# This makes central stock reduce visibly in /inventory/current-stock.


# stock_allocation_routes.py — SIMPLIFIED
#
# Write actions (allocate / transfer / return-to-central) have been REMOVED.
# All stock movement between Central and Stores now goes through the
# Dispatch → Receive flow in stock_transfers_routes.py, which gives a real
# audit trail (refNo, transporter, logistics) and an explicit confirmation
# step at the destination instead of an instant silent transfer.
#
# This file now only provides READ-ONLY summary views:
#   - /central-stock        → current central inventory snapshot
#   - /store-stock/{id}     → current store inventory snapshot (enriched)
#   - /history               → alias over stock_transfers_collection
#
# If old frontend code still calls POST /stock-allocation/allocate etc.,
# it will now 410 Gone with a pointer to the new endpoint.


# stock_allocation_routes.py — TENANT-SCOPED
#
# ⚠️ ASSUMPTION FLAGGED: this file authenticates via get_store_context()
# from .store_helper, which I have not seen the source of. Every other file
# in this pass uses deps.get_tenant()/get_hq_tenant(), which returns a dict
# containing "tenant_id" (confirmed from deps.py earlier in this
# conversation). I'm assuming get_store_context() returns a comparable dict
# that ALSO includes "tenant_id" — since store admins are still admins of
# one tenant, just scoped further to one store within it, that would be the
# consistent design. If store_helper.py's get_store_context() does NOT
# currently return tenant_id, every "store[\"tenant_id\"]" reference below
# will KeyError at runtime and store_helper.py needs the same tenant_id
# resolution added to it that deps.get_tenant() already has. Please check
# store_helper.py against this assumption before deploying.
#
# Everything else follows the same pattern as the rest of this pass:
# every query against inventory_collection and store_stock_collection is
# now scoped to tenant_id, so Citimart's central/store stock is invisible
# to Zudio or BigBasket even if store_id values happened to collide.

from datetime import datetime
import secrets
from typing import Dict

from fastapi import APIRouter, HTTPException, Header
from app.db import (
    inventory_collection, store_stock_collection, stock_transfers_collection,
    tenants_collection, product_collection, stock_adjustments_collection,
    grc_collection, stores_collection,
)
from app.raphaaa_product_enrichment import is_raphaaa_tenant, proposed_product_name
from .store_helper import get_store_context, assert_staff_tab

router = APIRouter(prefix="/stock-allocation", tags=["Stock Allocation"])


def _assert_store_access(store: dict, store_id: str) -> None:
    """A store-scoped account may only read or maintain its own location."""
    if store.get("scope") == "store" and store.get("store_id") != store_id:
        raise HTTPException(status_code=403, detail="You can only access stock for your assigned store.")


async def _is_single_store_tenant(tenant_id: str) -> bool:
    tenant = await tenants_collection.find_one({"tenant_id": tenant_id}, {"account_type": 1})
    return (tenant or {}).get("account_type") == "single_store"


async def _raphaaa_item_names(tenant_id: str) -> Dict[str, str]:
    """Live Product Master names for Raphaaa, keyed by barcode.

    This screen otherwise reads `description` off the stock document itself,
    which is a frozen snapshot from whenever stock was last imported — for
    Raphaaa that snapshot can be a bad source value (e.g. a date landed in
    the Description column). Computing the name live from the current
    Product Master, the same way Forecast & Analytics already does, means
    this screen is always correct without depending on a stock re-import or
    the Product Cleanup "Apply" step having been re-run. No-op for every
    other tenant.
    """
    if not is_raphaaa_tenant(tenant_id):
        return {}
    names: Dict[str, str] = {}
    projection = {
        "barcode": 1, "product_name": 1, "description": 1, "sku": 1, "base_sku": 1,
        "division": 1, "section": 1, "department": 1, "design_no": 1, "category1": 1,
        "style": 1, "category3": 1, "product_type": 1, "category4": 1, "variants": 1,
    }
    async for product in product_collection.find({"tenant_id": tenant_id}, projection):
        barcode = (product.get("barcode") or "").strip()
        if barcode:
            names[barcode] = proposed_product_name(product)
        for variant in product.get("variants") or []:
            variant_barcode = (variant.get("barcode") or "").strip()
            if variant_barcode:
                names[variant_barcode] = proposed_product_name({**product, **variant})
    return names


def _gst_split(gst_rate: float, cgst_rate: float, sgst_rate: float, igst_rate: float):
    """Many products only ever had a single combined gst_rate set, never the
    cgst_rate/sgst_rate/igst_rate split fields -- same derivation products.py
    uses when one is edited without the others (intra-state CGST+SGST = gst,
    inter-state IGST = gst)."""
    if gst_rate and not (cgst_rate or sgst_rate):
        cgst_rate = sgst_rate = round(gst_rate / 2, 2)
    if gst_rate and not igst_rate:
        igst_rate = gst_rate
    return cgst_rate, sgst_rate, igst_rate


def _variant_token(value: str, fallback: str) -> str:
    cleaned = "".join(ch for ch in str(value or "").upper() if ch.isalnum())
    return cleaned[:4] or fallback


async def _variant_sku_available(tenant_id: str, sku: str) -> bool:
    if await product_collection.find_one(
        {"tenant_id": tenant_id, "$or": [{"sku": sku}, {"base_sku": sku}, {"variants.sku": sku}]}, {"_id": 1}
    ):
        return False
    if await inventory_collection.find_one({"tenant_id": tenant_id, "sku": sku}, {"_id": 1}):
        return False
    return not bool(await store_stock_collection.find_one({"tenant_id": tenant_id, "sku": sku}, {"_id": 1}))


async def _generate_variant_sku(tenant_id: str, base_sku: str, size: str, color: str) -> str:
    base = (base_sku or "ITEM").strip().upper()
    suffix = "-".join([_variant_token(size, "ONE"), _variant_token(color, "CLR")])
    for sequence in range(1, 1000):
        candidate = f"{base}-{suffix}" if sequence == 1 else f"{base}-{suffix}-{sequence:02d}"
        if await _variant_sku_available(tenant_id, candidate):
            return candidate
    raise HTTPException(status_code=500, detail="Could not allocate a unique variant SKU. Please try again.")


async def _generate_variant_barcode() -> str:
    """Internal eight-digit barcode, unique across RMS product/receipt data."""
    for _ in range(30):
        payload = f"{secrets.randbelow(10_000_000):07d}"
        weighted = sum(int(digit) * (3 if index % 2 == 0 else 1) for index, digit in enumerate(reversed(payload)))
        barcode = f"{payload}{(10 - weighted % 10) % 10}"
        exists = await product_collection.find_one(
            {"$or": [{"barcode": barcode}, {"variants.barcode": barcode}]}, {"_id": 1}
        )
        if not exists:
            exists = await grc_collection.find_one({"items.barcode": barcode}, {"_id": 1})
        if not exists:
            return barcode
    raise HTTPException(status_code=500, detail="Could not allocate a unique barcode. Please try again.")


# ─────────────────────────────────────────────────────────────────────────────
# GET /stock-allocation/central-stock
# stockQty already reflects "available" — goods in transit (Dispatched, not
# yet Received) have already been deducted by stock_transfers_routes.py.
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/central-stock")
async def get_central_stock(authorization: str = Header(None)):
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    # Shared read used by BOTH Stock Allocation ("stock.allocation") and
    # Stock Transfer ("stock.transfer") -- a single-tab gate here would
    # wrongly block a staff login granted only one of the two. Each page's
    # own primary action is gated on its own specific tab elsewhere; this
    # underlying data read stays open to any staff login that reached it.

    # is_master rows mirror the SUM of their own variant rows (see
    # inventory_product_routes.py's _sync_to_inventory) -- including them
    # here would double-count both quantity and value against the variants.
    inventory_docs = await inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}).to_list(None)

    # Data-hub-synced stock (e.g. Raphaaa) writes sku/division/section/
    # department onto the Product Master only, never onto the central
    # inventory record itself -- same gap get_store_stock already works
    # around below. Batched the same way to avoid a per-row query.
    barcodes = list({doc.get("barcode", "") for doc in inventory_docs if doc.get("barcode")})
    product_by_barcode = {}
    async for product_doc in product_collection.find(
        {"barcode": {"$in": barcodes}, "tenant_id": tenant_id},
        {"barcode": 1, "sku": 1, "division": 1, "section": 1, "department": 1, "category1": 1, "hsn_code": 1,
         "gst_rate": 1, "cgst_rate": 1, "sgst_rate": 1, "igst_rate": 1},
    ):
        product_by_barcode[product_doc.get("barcode", "")] = product_doc

    rows = []
    for doc in inventory_docs:
        barcode = doc.get("barcode", "")
        product = product_by_barcode.get(barcode, {})
        stock_qty = float(doc.get("stockQty", 0))
        gst_rate  = float(doc.get("gst_rate")  if doc.get("gst_rate")  is not None else (product.get("gst_rate")  or 0))
        cgst_rate, sgst_rate, igst_rate = _gst_split(
            gst_rate,
            float(doc.get("cgst_rate") if doc.get("cgst_rate") is not None else (product.get("cgst_rate") or 0)),
            float(doc.get("sgst_rate") if doc.get("sgst_rate") is not None else (product.get("sgst_rate") or 0)),
            float(doc.get("igst_rate") if doc.get("igst_rate") is not None else (product.get("igst_rate") or 0)),
        )
        rows.append({
            "barcode":     barcode,
            "stockQty":    stock_qty,
            "available":   max(0, stock_qty),
            "description": doc.get("description", ""),
            "sku":         doc.get("sku") or product.get("sku") or "",
            "division":    doc.get("division") or product.get("division") or "",
            "section":     doc.get("section") or product.get("section") or "",
            "department":  doc.get("department") or product.get("department") or "",
            # category1 is Design No. for garments (see inventory_product_routes.py) --
            # already stored directly on this inventory_collection row, no extra query.
            "design_no":   doc.get("category1") or product.get("category1") or "",
            "size_label":  doc.get("size_label", ""),
            "color":       doc.get("color", ""),
            "hsn_code":    doc.get("hsn_code") or product.get("hsn_code") or "",
            "gst_rate":    gst_rate,
            "cgst_rate":   cgst_rate,
            "sgst_rate":   sgst_rate,
            "igst_rate":   igst_rate,
            "mrp":         float(doc.get("mrp") or doc.get("rate") or 0),
            "rate":        float(doc.get("mrp") or doc.get("rate") or 0),
        })
    return {"status": "success", "count": len(rows), "data": rows}


# ─────────────────────────────────────────────────────────────────────────────
# GET /stock-allocation/store-stock/{store_id}
# Enriches store_stock rows with product info from central inventory.
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/store-stock/{store_id}")
async def get_store_stock(store_id: str, authorization: str = Header(None)):
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    _assert_store_access(store, store_id)
    # Shared read used by Stock Allocation, Store Stock ("stock.storeStock"),
    # Stock Adjustment, and Stock Transfer alike -- _assert_store_access
    # above is the check that actually matters here (a store-scoped login
    # can only ever read its OWN store regardless); gating this specific
    # read on just "stock.allocation" would wrongly 403 a store's own Store
    # Stock page for a staff login that was never granted that tab at all.
    is_single_store = await _is_single_store_tenant(tenant_id)

    store_docs = await store_stock_collection.find({"store_id": store_id, "tenant_id": tenant_id}).to_list(None)

    # One batched lookup instead of a central-inventory query per row — with
    # a few thousand SKUs allocated to a store, the old per-row find_one()
    # meant that many sequential round-trips, slow enough to blow past the
    # reverse proxy's timeout and kill the connection before any response
    # (including its CORS header) ever reached the browser.
    barcodes = list({doc.get("barcode", "") for doc in store_docs if doc.get("barcode")})
    central_by_barcode = {}
    async for central_doc in inventory_collection.find({"barcode": {"$in": barcodes}, "tenant_id": tenant_id}):
        central_by_barcode[central_doc.get("barcode", "")] = central_doc

    # Data-hub-synced stock (e.g. citimart) writes division/section/
    # department onto the Product Master only, never onto the central
    # inventory record itself — central_by_barcode is missing this
    # classification entirely for that stock, which is why it showed up
    # blank here. Product Master is the real source for it, so it's the
    # next fallback after central, batched the same way to avoid a
    # per-row query.
    product_by_barcode = {}
    async for product_doc in product_collection.find(
        {"barcode": {"$in": barcodes}, "tenant_id": tenant_id},
        {"barcode": 1, "division": 1, "section": 1, "department": 1, "sku": 1, "product_name": 1, "category1": 1, "hsn_code": 1,
         "gst_rate": 1, "cgst_rate": 1, "sgst_rate": 1, "igst_rate": 1},
    ):
        product_by_barcode[product_doc.get("barcode", "")] = product_doc

    rows = []
    for doc in store_docs:
        barcode = doc.get("barcode", "")
        central = central_by_barcode.get(barcode) or {}
        product = product_by_barcode.get(barcode) or {}
        gst_rate = float(doc.get("gst_rate") or central.get("gst_rate") or product.get("gst_rate") or 0)
        cgst_rate, sgst_rate, igst_rate = _gst_split(
            gst_rate,
            float(doc.get("cgst_rate") or central.get("cgst_rate") or product.get("cgst_rate") or 0),
            float(doc.get("sgst_rate") or central.get("sgst_rate") or product.get("sgst_rate") or 0),
            float(doc.get("igst_rate") or central.get("igst_rate") or product.get("igst_rate") or 0),
        )

        rows.append({
            "barcode":     barcode,
            "stockQty":    float(doc.get("stockQty", 0)),
            "store_id":    doc.get("store_id"),
            "store_name":  doc.get("store_name", ""),
            # Existing retailer stores continue to use central product master
            # data. A single-store owner may maintain local item details.
            "description": (doc.get("description") if is_single_store else None) or central.get("description") or central.get("product") or product.get("product_name") or barcode,
            "sku":         (doc.get("sku") if is_single_store else None) or central.get("sku") or product.get("sku") or "",
            "division":    (doc.get("division") if is_single_store else None) or central.get("division") or product.get("division") or "",
            "section":     (doc.get("section") if is_single_store else None) or central.get("section") or product.get("section") or "",
            "department":  (doc.get("department") if is_single_store else None) or central.get("department") or product.get("department") or "",
            "design_no":   doc.get("category1") or central.get("category1") or product.get("category1") or "",
            "mrp":         float(((doc.get("mrp") or doc.get("rate")) if is_single_store else None) or central.get("mrp") or central.get("rate") or 0),
            "rate":        float(((doc.get("rate") or doc.get("mrp")) if is_single_store else None) or central.get("rate") or central.get("mrp") or 0),
            "vendor_name": (doc.get("vendor_name") if is_single_store else None) or central.get("vendor_name", ""),
            "size_label": doc.get("size_label", ""),
            "color":      doc.get("color", ""),
            "hsn_code":   doc.get("hsn_code") or central.get("hsn_code") or product.get("hsn_code") or "",
            "gst_rate":   gst_rate,
            "cgst_rate":  cgst_rate,
            "sgst_rate":  sgst_rate,
            "igst_rate":  igst_rate,
        })

    return {"status": "success", "store_id": store_id, "count": len(rows), "data": rows}


# ─────────────────────────────────────────────────────────────────────────────
# GET /stock-allocation/store-summary
# One row per store/branch PLUS Central, side by side — for HQ oversight
# that needs to compare stock across locations at a glance, not pick one
# store at a time via /store-stock/{store_id}.
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/store-summary")
async def get_store_stock_summary(authorization: str = Header(None)):
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    if store.get("scope") == "store":
        raise HTTPException(status_code=403, detail="Store-wise summary is an HQ view.")
    assert_staff_tab(store, "stock.allocation")
    is_single_store = await _is_single_store_tenant(tenant_id)

    # Multi-store retailers price stock from the central product master —
    # store_stock documents don't carry their own mrp/rate (same rule
    # get_store_stock applies). Build a barcode -> price lookup once instead
    # of a query per store_stock row.
    #
    # Second fallback layer: some stock (e.g. Raphaa's Data Hub stock-file
    # import) writes stockQty/description onto inventory_collection but never
    # writes mrp/rate there at all, so the lookup above stays 0 forever. Fall
    # back to the Product Master's own price for exactly that case — this
    # only ever fires when the stock doc's own price was already 0, so a
    # tenant whose stock docs already carry a price is completely unaffected.
    #
    # Raphaaa only: value at cost (Standard Rate) instead of MRP, to match
    # their source ERP's "Closing Amt" column (a cost-basis figure) rather
    # than the "RSP VALUE" (retail-basis) figure MRP would produce — those
    # two are legitimately different numbers in their own export. Every other
    # tenant keeps the existing MRP-first order untouched.
    is_raphaaa = is_raphaaa_tenant(tenant_id)
    product_prices: dict = {}
    async for doc in product_collection.find({"tenant_id": tenant_id}, {"barcode": 1, "mrp": 1, "selling_price": 1, "cost_price": 1}):
        barcode = doc.get("barcode", "")
        if not barcode:
            continue
        if is_raphaaa:
            product_prices[barcode] = float(doc.get("cost_price") or doc.get("mrp") or doc.get("selling_price") or 0)
        else:
            product_prices[barcode] = float(doc.get("mrp") or doc.get("selling_price") or doc.get("cost_price") or 0)

    central_prices: dict = {}
    central_qty = 0.0
    central_value = 0.0
    central_items = 0
    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}):
        barcode = doc.get("barcode", "")
        price = float(doc.get("mrp") or doc.get("rate") or 0) or product_prices.get(barcode, 0.0)
        if barcode:
            central_prices[barcode] = price
        qty = float(doc.get("stockQty", 0))
        if qty > 0:
            central_items += 1
        central_qty += qty
        # Raphaaa only: when the Data Hub stock import captured this location's
        # real Closing Amt for this product, use it verbatim instead of
        # recomputing qty x cost_price — the file's own value already accounts
        # for whatever Standard Rate applied to that specific batch, which one
        # shared Product Master cost_price can't represent.
        if is_raphaaa and doc.get("stockValue") is not None:
            central_value += float(doc.get("stockValue") or 0)
        else:
            central_value += qty * price

    # Seed every active store/branch so locations with zero stock still show
    # a row, not just whichever ones happen to have store_stock documents.
    rows_by_store: dict = {}
    async for s in stores_collection.find({"tenant_id": tenant_id, "active": True}):
        rows_by_store[str(s["_id"])] = {
            "store_id": str(s["_id"]), "store_name": s.get("name", ""),
            "item_count": 0, "total_qty": 0.0, "total_value": 0.0,
        }

    async for doc in store_stock_collection.find({"tenant_id": tenant_id}):
        store_id = doc.get("store_id")
        if not store_id:
            continue
        barcode = doc.get("barcode", "")
        qty = float(doc.get("stockQty", 0))
        own_price = float(doc.get("mrp") or doc.get("rate") or 0) if is_single_store else 0.0
        price = own_price or central_prices.get(barcode, 0.0) or product_prices.get(barcode, 0.0)
        value = float(doc.get("stockValue") or 0) if (is_raphaaa and doc.get("stockValue") is not None) else qty * price
        row = rows_by_store.setdefault(store_id, {
            "store_id": store_id, "store_name": doc.get("store_name", ""),
            "item_count": 0, "total_qty": 0.0, "total_value": 0.0,
        })
        if qty > 0:
            row["item_count"] += 1
        row["total_qty"] += qty
        row["total_value"] += value

    rows = [
        {"store_id": None, "store_name": "Central (unallocated)",
         "item_count": central_items, "total_qty": round(central_qty, 2), "total_value": round(central_value, 2)},
        *[{**r, "total_qty": round(r["total_qty"], 2), "total_value": round(r["total_value"], 2)}
          for r in sorted(rows_by_store.values(), key=lambda r: r["store_name"])],
    ]
    return {"status": "success", "data": rows, "tenant_id": tenant_id}


# ─────────────────────────────────────────────────────────────────────────────
# GET /stock-allocation/item-matrix
# Item-level version of store-summary: one row per product, one column per
# store (+ Central), so HQ can see exactly which branch holds how much of a
# specific SKU — not just each store's aggregate total.
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/item-matrix")
async def get_item_matrix(
    search: str = "",
    limit: int = 200,
    authorization: str = Header(None),
):
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    if store.get("scope") == "store":
        raise HTTPException(status_code=403, detail="Item-level store comparison is an HQ view.")
    assert_staff_tab(store, "stock.allocation")
    limit = max(1, min(limit, 1000))

    stores_list = []
    async for s in stores_collection.find({"tenant_id": tenant_id, "active": True}).sort("name", 1):
        stores_list.append({"id": str(s["_id"]), "name": s.get("name", "")})

    products: dict = {}

    async for doc in inventory_collection.find({"tenant_id": tenant_id, "is_master": {"$ne": True}}):
        barcode = doc.get("barcode", "")
        if not barcode:
            continue
        products[barcode] = {
            "barcode": barcode,
            "description": doc.get("description", "") or doc.get("product", "") or barcode,
            "sku": doc.get("sku", ""),
            "central_qty": float(doc.get("stockQty", 0)),
            "store_qty": {},
        }

    async for doc in store_stock_collection.find({"tenant_id": tenant_id}):
        barcode = doc.get("barcode", "")
        store_id = doc.get("store_id")
        if not barcode or not store_id:
            continue
        row = products.setdefault(barcode, {
            "barcode": barcode,
            "description": doc.get("description", "") or barcode,
            "sku": doc.get("sku", ""),
            "central_qty": 0.0,
            "store_qty": {},
        })
        row["store_qty"][store_id] = row["store_qty"].get(store_id, 0) + float(doc.get("stockQty", 0))

    item_names = await _raphaaa_item_names(tenant_id)
    for barcode, row in products.items():
        live_name = item_names.get(barcode)
        if live_name:
            row["description"] = live_name

    rows = list(products.values())
    if search:
        needle = search.strip().lower()
        rows = [r for r in rows if needle in r["barcode"].lower() or needle in r["description"].lower() or needle in r["sku"].lower()]
    rows.sort(key=lambda r: r["description"] or r["barcode"])
    total_count = len(rows)
    rows = rows[:limit]

    return {"status": "success", "stores": stores_list, "count": total_count, "data": rows}


@router.patch("/store-stock/{store_id}/{barcode}")
async def update_store_stock_details(
    store_id: str,
    barcode: str,
    payload: dict,
    authorization: str = Header(None),
):
    """Update non-quantity details for an item at a store.

    Stock quantities deliberately cannot be edited here. Quantity changes must
    use `/inventory/stock-adjustments`, which records the reason and keeps the
    ledger correct for audit and reconciliation.
    """
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    _assert_store_access(store, store_id)
    assert_staff_tab(store, "stock.storeStock")
    if not await _is_single_store_tenant(tenant_id):
        raise HTTPException(status_code=403, detail="Store item editing is available only for single-store owners.")

    if "stockQty" in payload or "quantity" in payload:
        raise HTTPException(
            status_code=400,
            detail="Use Stock Adjustment to change quantity so the stock ledger remains accurate.",
        )

    allowed = {"description", "sku", "division", "section", "department", "rate", "mrp", "vendor_name"}
    changes = {key: payload[key] for key in allowed if key in payload}
    if not changes:
        raise HTTPException(status_code=400, detail="No editable item details were supplied.")

    for key in ("rate", "mrp"):
        if key in changes:
            try:
                changes[key] = max(0, float(changes[key] or 0))
            except (TypeError, ValueError):
                raise HTTPException(status_code=400, detail=f"{key.upper()} must be a valid number.")
    for key in allowed - {"rate", "mrp"}:
        if key in changes:
            changes[key] = str(changes[key] or "").strip()

    changes["updatedAt"] = datetime.utcnow()
    result = await store_stock_collection.update_one(
        {"store_id": store_id, "tenant_id": tenant_id, "barcode": barcode},
        {"$set": changes},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Store stock item was not found.")

    return {"status": "success", "message": "Store item details updated. Quantity was not changed."}


@router.get("/store-stock/{store_id}/{barcode}/variants")
async def get_single_store_variants(store_id: str, barcode: str, authorization: str = Header(None)):
    """Return the sellable variants for a single-store product."""
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    _assert_store_access(store, store_id)
    if not await _is_single_store_tenant(tenant_id):
        raise HTTPException(status_code=403, detail="Variant management is available only for single-store owners.")

    product = await product_collection.find_one({
        "tenant_id": tenant_id,
        "$or": [{"barcode": barcode}, {"variants.barcode": barcode}],
    })
    variants = []
    if product and product.get("has_variants"):
        for item in product.get("variants", []):
            variant_barcode = (item.get("barcode") or "").strip()
            stock = await store_stock_collection.find_one(
                {"tenant_id": tenant_id, "store_id": store_id, "barcode": variant_barcode},
                {"stockQty": 1, "_id": 0},
            ) or {}
            variants.append({
                "barcode": variant_barcode,
                "sku": item.get("sku", ""),
                "size_label": item.get("size_label", ""),
                "color": item.get("color", ""),
                "rate": float(item.get("cost_price") or product.get("cost_price") or 0),
                "mrp": float(item.get("mrp") or product.get("mrp") or 0),
                "stockQty": float(stock.get("stockQty", 0)),
            })
    return {"status": "success", "variants": variants}


@router.post("/store-stock/{store_id}/{barcode}/variants", status_code=201)
async def create_single_store_variants(
    store_id: str,
    barcode: str,
    payload: dict,
    authorization: str = Header(None),
):
    """Create size/colour combinations as distinct POS-ready store SKUs.

    This route is deliberately exclusive to a `single_store` tenant. Each
    combination gets a barcode, SKU, product-master variant, store stock row,
    and an opening-stock ledger entry where quantity was supplied.
    """
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    _assert_store_access(store, store_id)
    assert_staff_tab(store, "stock.storeStock")
    if not await _is_single_store_tenant(tenant_id):
        raise HTTPException(status_code=403, detail="Variant management is available only for single-store owners.")

    source_row = await store_stock_collection.find_one(
        {"tenant_id": tenant_id, "store_id": store_id, "barcode": barcode}
    )
    if not source_row:
        raise HTTPException(status_code=404, detail="Store stock item was not found.")

    requested = payload.get("variants") or []
    if not isinstance(requested, list) or not requested:
        raise HTTPException(status_code=400, detail="Add at least one size/colour combination.")
    if len(requested) > 100:
        raise HTTPException(status_code=400, detail="A maximum of 100 variants can be created at once.")

    product = await product_collection.find_one({
        "tenant_id": tenant_id,
        "$or": [{"barcode": barcode}, {"variants.barcode": barcode}],
    })
    if product and product.get("has_variants"):
        parent_barcode = product.get("barcode") or barcode
        existing_variants = list(product.get("variants") or [])
    else:
        parent_barcode = barcode
        # Keep any pre-existing/unclassified stock as its own variant rather
        # than silently moving or losing it during the conversion.
        existing_variants = [{
            "barcode": barcode,
            "sku": source_row.get("sku", ""),
            "size_label": "",
            "color": "",
            "cost_price": float(source_row.get("rate") or 0),
            "mrp": float(source_row.get("mrp") or source_row.get("rate") or 0),
            "stock": float(source_row.get("stockQty") or 0),
        }]

    seen = {
        ((item.get("size_label") or "").strip().lower(), (item.get("color") or "").strip().lower())
        for item in existing_variants
    }
    new_variants, adjustment_lines = [], []
    base_sku = (payload.get("sku") or source_row.get("sku") or "ITEM").strip()
    for incoming in requested:
        size = str(incoming.get("size_label") or "").strip()
        color = str(incoming.get("color") or "").strip()
        if not size and not color:
            raise HTTPException(status_code=400, detail="Every variant needs at least a size or a colour.")
        key = (size.lower(), color.lower())
        if key in seen:
            raise HTTPException(status_code=400, detail=f"Duplicate variant: {size or 'One Size'} / {color or 'Default colour'}.")
        seen.add(key)
        try:
            opening_qty = int(float(incoming.get("opening_qty") or 0))
            rate = max(0, float(incoming.get("rate") or source_row.get("rate") or 0))
            mrp = max(0, float(incoming.get("mrp") or source_row.get("mrp") or rate))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Variant quantity, rate, and MRP must be valid numbers.")
        if opening_qty < 0:
            raise HTTPException(status_code=400, detail="Opening quantity cannot be negative.")

        variant_barcode = await _generate_variant_barcode()
        variant_sku = await _generate_variant_sku(tenant_id, base_sku, size, color)
        variant = {
            "barcode": variant_barcode,
            "sku": variant_sku,
            "size_label": size,
            "color": color,
            "cost_price": rate,
            "mrp": mrp,
            "selling_price": mrp,
            "stock": opening_qty,
        }
        new_variants.append(variant)
        adjustment_lines.append({
            "barcode": variant_barcode,
            "sku": variant_sku,
            "product": payload.get("description") or source_row.get("description") or barcode,
            "division": payload.get("division") or source_row.get("division") or "",
            "section": payload.get("section") or source_row.get("section") or "",
            "department": payload.get("department") or source_row.get("department") or "",
            "qty_change": opening_qty,
            "reason": "Variant opening stock",
            "remarks": f"Created {size or 'one size'} / {color or 'default colour'} variant",
        })

    all_variants = existing_variants + new_variants
    product_details = {
        "tenant_id": tenant_id,
        "barcode": parent_barcode,
        "sku": base_sku,
        "product_name": payload.get("description") or source_row.get("description") or barcode,
        "description": payload.get("description") or source_row.get("description") or barcode,
        "division": payload.get("division") or source_row.get("division") or "",
        "section": payload.get("section") or source_row.get("section") or "",
        "department": payload.get("department") or source_row.get("department") or "",
        "cost_price": float(payload.get("rate") or source_row.get("rate") or 0),
        "mrp": float(payload.get("mrp") or source_row.get("mrp") or source_row.get("rate") or 0),
        "has_variants": True,
        "variant_type": "size-colour",
        "variants": all_variants,
        "stockQty": sum(float(item.get("stock") or 0) for item in all_variants),
        "quantity": sum(float(item.get("stock") or 0) for item in all_variants),
        "updatedAt": datetime.utcnow(),
    }
    await product_collection.update_one(
        {"tenant_id": tenant_id, "barcode": parent_barcode},
        {"$set": product_details, "$setOnInsert": {"createdAt": datetime.utcnow(), "source": "single_store"}},
        upsert=True,
    )

    for variant in new_variants:
        await store_stock_collection.insert_one({
            "tenant_id": tenant_id,
            "store_id": store_id,
            "store_name": store.get("store_name") or source_row.get("store_name", ""),
            "barcode": variant["barcode"],
            "sku": variant["sku"],
            "description": product_details["description"],
            "division": product_details["division"],
            "section": product_details["section"],
            "department": product_details["department"],
            "rate": variant["cost_price"],
            "mrp": variant["mrp"],
            "size_label": variant["size_label"],
            "color": variant["color"],
            "stockQty": variant["stock"],
            "source": "single_store_variant",
            "createdAt": datetime.utcnow(),
            "updatedAt": datetime.utcnow(),
            "adjustments": [{
                "qty_change": variant["stock"], "reason": "Variant opening stock",
                "adjustedBy": "Store Owner", "adjustedAt": datetime.utcnow().isoformat(),
                "source": "single_store_variant_creation",
            }],
        })

    if any(line["qty_change"] for line in adjustment_lines):
        await stock_adjustments_collection.insert_one({
            "date": datetime.utcnow().strftime("%Y-%m-%d %H:%M"),
            "warehouse": store.get("store_name") or source_row.get("store_name", "Store"),
            "ref_no": f"VAR-OPEN-{datetime.utcnow().strftime('%y%m%d%H%M%S')}",
            "created_by": "Store Owner",
            "note": "Opening stock recorded while creating product variants.",
            "lines": adjustment_lines,
            "tenant_id": tenant_id,
            "store_id": store_id,
            "store_name": store.get("store_name", ""),
            "created_at": datetime.utcnow(),
        })

    return {"status": "success", "message": f"Created {len(new_variants)} product variant(s).", "variants": new_variants}


# ─────────────────────────────────────────────────────────────────────────────
# GET /stock-allocation/history
# Reads from stock_transfers_collection — every Dispatch and Receive event
# is a real transfer document, so history is a filtered/flattened view over
# that collection.
#
# NOTE: stock_transfers_collection itself isn't one of the files reviewed in
# this conversation. If it doesn't yet carry tenant_id, this filter is a
# no-op the same way inventory_collection was before this pass — it needs
# the same tenant_id stamp added at the point stock_transfers documents are
# created (in stock_transfers_routes.py, not shown here).
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/history")
async def get_allocation_history(store_id: str = None, barcode: str = None, authorization: str = Header(None)):
    store = await get_store_context(authorization)
    tenant_id = store.get("tenant_id")
    if not tenant_id:
        raise HTTPException(status_code=403, detail="No tenant assigned to this account.")
    assert_staff_tab(store, "stock.allocation")

    query = {"tenant_id": tenant_id}
    if store_id:
        query["$or"] = [{"from_store_id": store_id}, {"to_store_id": store_id}]
    if barcode:
        query["lines.barcode"] = barcode

    docs = await stock_transfers_collection.find(query).sort("createdAt", -1).limit(200).to_list(None)

    # Older transfers (dispatched before HSN/GST were captured on the line
    # itself) have nothing stored on the line -- fall back to a live lookup
    # by barcode so History / the Transfer Out PDF still show the product's
    # current HSN code and GST rate instead of blank/zero. Batched once for
    # every barcode across all 200 transfers rather than per-line.
    all_barcodes = list({l.get("barcode", "") for d in docs for l in d.get("lines", []) if l.get("barcode")})
    tax_by_barcode = {}
    async for inv in inventory_collection.find(
        {"barcode": {"$in": all_barcodes}, "tenant_id": tenant_id},
        {"barcode": 1, "hsn_code": 1, "gst_rate": 1, "cgst_rate": 1, "sgst_rate": 1, "igst_rate": 1},
    ):
        tax_by_barcode[inv.get("barcode", "")] = inv
    missing = [bc for bc in all_barcodes if bc not in tax_by_barcode or not tax_by_barcode[bc].get("hsn_code")]
    if missing:
        async for prod in product_collection.find(
            {"barcode": {"$in": missing}, "tenant_id": tenant_id},
            {"barcode": 1, "hsn_code": 1, "gst_rate": 1, "cgst_rate": 1, "sgst_rate": 1, "igst_rate": 1},
        ):
            bc = prod.get("barcode", "")
            existing = tax_by_barcode.get(bc, {})
            tax_by_barcode[bc] = {**prod, **{k: v for k, v in existing.items() if v}}

    for tax in tax_by_barcode.values():
        tax["cgst_rate"], tax["sgst_rate"], tax["igst_rate"] = _gst_split(
            tax.get("gst_rate") or 0, tax.get("cgst_rate") or 0, tax.get("sgst_rate") or 0, tax.get("igst_rate") or 0,
        )

    rows = []
    for doc in docs:
        # createdAt is stored as a naive UTC datetime (datetime.utcnow()) --
        # tagging it explicitly as UTC here lets the browser's Date parser
        # convert it to the viewer's local time instead of silently treating
        # the raw UTC clock digits as if they were already local (which is
        # what `str(doc.get("createdAt",""))[:19]` used to do, showing a
        # time several hours off from when the dispatch actually happened).
        _created = doc.get("createdAt")
        created_iso = (_created.isoformat() + "Z") if isinstance(_created, datetime) else str(_created or "")
        for line in doc.get("lines", []):
            if barcode and line.get("barcode") != barcode:
                continue
            tax = tax_by_barcode.get(line.get("barcode", ""), {})
            rows.append({
                "id":         str(doc["_id"]),
                "barcode":    line.get("barcode", ""),
                "product":    line.get("product", ""),
                "rate":       line.get("rate", 0),
                "value":      line.get("value", 0),
                "qty":        line.get("qty", 0),
                "hsn_code":   line.get("hsn_code") or tax.get("hsn_code", ""),
                "gst_rate":   line.get("gst_rate")  or tax.get("gst_rate", 0),
                "cgst_rate":  line.get("cgst_rate") or tax.get("cgst_rate", 0),
                "sgst_rate":  line.get("sgst_rate") or tax.get("sgst_rate", 0),
                "igst_rate":  line.get("igst_rate") or tax.get("igst_rate", 0),
                "type":       "allocation" if doc.get("type") == "Out" and not doc.get("from_store_id") else
                              "return_to_central" if doc.get("type") == "Out" and not doc.get("to_store_id") else
                              "transfer" if doc.get("type") == "Out" else "receive",
                "status":     doc.get("status", ""),
                "from_store": doc.get("fromWh", "Central"),
                "to_store":   doc.get("toWh", ""),
                "notes":      doc.get("remarks", ""),
                "refNo":      doc.get("refNo", ""),
                "invoiceNo":  doc.get("invoiceNo", ""),
                "createdBy":  doc.get("createdBy", ""),
                "created_at": created_iso,
            })

    return {"status": "success", "count": len(rows), "data": rows}


# ─────────────────────────────────────────────────────────────────────────────
# Deprecated write endpoints — return 410 Gone pointing to the new flow.
# No tenant scoping needed here since these never touch data — they only
# raise. Left exactly as before.
# ─────────────────────────────────────────────────────────────────────────────

@router.post("/allocate")
async def allocate_stock_deprecated():
    raise HTTPException(
        status_code=410,
        detail="This endpoint has moved. Use POST /stock-transfers/ (type=Out, to_store_id=<store>) "
               "followed by POST /stock-transfers/{id}/receive at the store."
    )


@router.post("/transfer")
async def transfer_stock_deprecated():
    raise HTTPException(
        status_code=410,
        detail="This endpoint has moved. Use POST /stock-transfers/ (type=Out, from_store_id, to_store_id) "
               "followed by POST /stock-transfers/{id}/receive at the destination."
    )


@router.post("/return-to-central")
async def return_to_central_deprecated():
    raise HTTPException(
        status_code=410,
        detail="This endpoint has moved. Use POST /stock-transfers/ (type=Out, from_store_id=<store>, "
               "to_store_id=null) followed by POST /stock-transfers/{id}/receive at HQ."
    )
