"""
inventory_store_stock_intake_routes.py
=======================================
Optional, additional way to bring NEW stock into RMS: upload a spreadsheet in
the same column shape as the Forecast & Analytics "Stock Snapshot" file
(Source Site / Locname, Division, Section, Department, Vendor, Barcode /
Item Code, rates, UOM, a closing-quantity column, etc.). Each row's quantity
is ADDED — never set/overwritten — to BOTH:

  * inventory_collection       (central / HQ warehouse stock) — every row,
                                 regardless of which store it's for
  * store_stock_collection     (the store that row resolves to)

so the item is immediately sellable at that store's Cashier POS, while also
showing up in central warehouse totals.

Store resolution per row (so ONE file can cover several stores, same as a
real Stock Snapshot export):
  1. If the row has a Source Site / Locname value that matches one of the
     tenant's real stores -> that store.
  2. If that value instead reads as a central/warehouse/HQ location -> no
     store is credited for that row, only central.
  3. If the row has no location value at all -> falls back to the single
     "default store" chosen on the upload screen.
  4. If a location value is present but matches neither a real store nor a
     central/HQ token, and no default store was chosen either -> the row is
     flagged as an error rather than guessed at.

Before commit, the caller gets back an aggregated summary — grouped by
product x store, plus each product's central-warehouse total — so exactly
what gets added where is visible before anything is written.

This is a brand-new, self-contained route — it does not import from, or
write to anything shared with, forecast_data_hub_routes.py (Data Hub),
grn_routes.py (GRN), or inventory_import_routes.py (bulk migration). Every
write here is tagged with its own batch id (source="store_stock_intake"),
so none of those other flows' own batch/rollback/"zero out anything missing
from the last run" logic can ever see or be affected by rows written here.

Two-step flow, same safety convention as every other importer in this app:
  POST /inventory/stock-intake/preview   — parse + validate only, nothing written
  POST /inventory/stock-intake/commit    — writes only the rows resubmitted
                                            after the caller reviewed the preview
  GET  /inventory/stock-intake/template  — downloadable CSV template
  GET  /inventory/stock-intake/stores    — stores this tenant can pick from
"""
import io
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

import pandas as pd
from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from .deps import get_hq_tenant
from .products import generate_base_sku, _remember_custom_units
from ..utils import generate_tenant_barcode
from ..db import product_collection, inventory_collection, store_stock_collection, stores_collection

router = APIRouter(prefix="/inventory/stock-intake", tags=["Inventory Stock Intake"])

CENTRAL_LABEL = "Central Warehouse / HQ"

# Same column names as the Forecast & Analytics Stock Snapshot template, so
# that same export can be dropped in here as-is — plus PRODUCT_NAME, which
# the Stock Snapshot file doesn't carry (it assumes the product already
# exists from a prior Sales import) but this tool needs for genuinely new
# products, since there's no such Sales import counterpart here.
TEMPLATE_COLUMNS = [
    "SOURCE SITE", "LOCNAME", "BARCODE", "ITEM_CODE", "PRODUCT_NAME",
    "DIVISION", "SECTION", "DEPARTMENT", "VENDOR", "HSN CODE",
    "STANDARD_RATE", "LAST_INWARD_RATE", "RSP", "MRP", "WSP", "UOM", "CLOSING_QTY",
]

_BARCODE_HEADERS = {"barcode", "rmsbarcode", "itemcode", "item_code", "code", "ean", "upc"}
_ITEM_CODE_HEADERS = {"itemcode", "item_code", "sku", "productcode"}
_NAME_HEADERS = {"productname", "product_name", "itemname", "item_name", "description", "name"}
_QTY_HEADERS = {"closingqty", "closing_qty", "qty", "quantity", "openingqty", "opening_qty", "stockqty", "stock_qty"}
_COST_HEADERS = {"standardrate", "standard_rate", "stdrate", "lastinwardrate", "last_inward_rate", "costprice", "cost_price", "rate"}
_MRP_HEADERS = {"mrp", "rsp"}
_UOM_HEADERS = {"uom", "unit"}
_DIVISION_HEADERS = {"division"}
_SECTION_HEADERS = {"section"}
_DEPARTMENT_HEADERS = {"department", "dept"}
_HSN_HEADERS = {"hsncode", "hsn"}
_LOCATION_HEADERS = {"sourcesite", "source_site", "locname", "location", "store", "storename"}

# Same spirit as the Data Hub's own location matching, kept small and
# self-contained here rather than imported, per this app's isolation
# convention for its importers.
_CENTRAL_TOKENS = ("warehouse", "central", "godown", "headoffice", "mainstore", "distributioncentre", "distributioncenter")
_CENTRAL_EXACT = {"ho", "wh", "hq", "cw", "cwh", "cws", "main"}


def _key(value) -> str:
    return str(value or "").strip().lower().replace(" ", "").replace("_", "")


def _is_central_label(value: str) -> bool:
    wanted = _key(value)
    if not wanted:
        return False
    return any(token in wanted for token in _CENTRAL_TOKENS) or wanted in _CENTRAL_EXACT


def _store_aliases(name: str) -> set:
    aliases = {_key(name)}
    if "-" in name:
        aliases.add(_key(name.split("-", 1)[1]))
    return {a for a in aliases if a}


def _match_store(value: str, stores: List[dict]) -> Optional[dict]:
    wanted = _key(value)
    if not wanted:
        return None
    for store in stores:
        if wanted in store["aliases"]:
            return store
    for store in stores:
        if any(len(alias) >= 4 and alias in wanted for alias in store["aliases"]):
            return store
    return None


def _parse_upload(filename: str, content: bytes) -> List[dict]:
    name = (filename or "").lower()
    try:
        if name.endswith(".csv"):
            df = pd.read_csv(io.BytesIO(content), dtype=str)
        elif name.endswith((".xlsx", ".xls")):
            df = pd.read_excel(io.BytesIO(content), dtype=str)
        else:
            raise HTTPException(status_code=400, detail="Unsupported file type — upload a .csv or .xlsx file.")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail="Could not read this file. Is it a valid CSV/Excel export?")

    df = df.where(pd.notnull(df), "")
    keyed = {_key(c): c for c in df.columns}

    def pick(aliases: set) -> Optional[str]:
        for alias in aliases:
            if alias in keyed:
                return keyed[alias]
        return None

    barcode_col = pick(_BARCODE_HEADERS)
    item_code_col = pick(_ITEM_CODE_HEADERS)
    if not barcode_col and not item_code_col:
        raise HTTPException(
            status_code=400,
            detail="This file has no Barcode/Item Code column. Download the template and match its headers.",
        )
    name_col = pick(_NAME_HEADERS)
    qty_col = pick(_QTY_HEADERS)
    if not qty_col:
        raise HTTPException(
            status_code=400,
            detail="This file has no quantity column (CLOSING_QTY / QTY). Download the template and match its headers.",
        )
    cost_col = pick(_COST_HEADERS)
    mrp_col = pick(_MRP_HEADERS)
    uom_col = pick(_UOM_HEADERS)
    division_col = pick(_DIVISION_HEADERS)
    section_col = pick(_SECTION_HEADERS)
    department_col = pick(_DEPARTMENT_HEADERS)
    hsn_col = pick(_HSN_HEADERS)
    location_col = pick(_LOCATION_HEADERS)

    rows = []
    for _, raw in df.iterrows():
        barcode = str(raw.get(barcode_col) or "").strip() if barcode_col else ""
        item_code = str(raw.get(item_code_col) or "").strip() if item_code_col else ""
        rows.append({
            "barcode": barcode or item_code,
            "product_name": str(raw.get(name_col) or "").strip() if name_col else "",
            "qty_raw": raw.get(qty_col) if qty_col else "",
            "cost_raw": raw.get(cost_col) if cost_col else "",
            "mrp_raw": raw.get(mrp_col) if mrp_col else "",
            "uom": str(raw.get(uom_col) or "").strip() if uom_col else "",
            "division": str(raw.get(division_col) or "").strip() if division_col else "",
            "section": str(raw.get(section_col) or "").strip() if section_col else "",
            "department": str(raw.get(department_col) or "").strip() if department_col else "",
            "hsn_code": str(raw.get(hsn_col) or "").strip() if hsn_col else "",
            "location": str(raw.get(location_col) or "").strip() if location_col else "",
        })
    return rows


def _to_float(value, default: float = 0.0) -> Optional[float]:
    text = str(value if value is not None else "").strip().replace(",", "")
    if not text:
        return default
    try:
        return float(text)
    except ValueError:
        return None


async def _existing_products_by_barcode(tenant_id: str, barcodes: List[str]) -> dict:
    found: dict = {}
    if not barcodes:
        return found
    async for p in product_collection.find(
        {"tenant_id": tenant_id, "barcode": {"$in": barcodes}},
        {"barcode": 1, "product_name": 1, "cost_price": 1, "mrp": 1, "unit": 1},
    ):
        found[p["barcode"]] = p
    return found


async def _tenant_stores(tenant_id: str) -> List[dict]:
    rows = []
    async for store in stores_collection.find({"tenant_id": tenant_id, "active": {"$ne": False}}, {"name": 1}):
        name = store.get("name") or "Store"
        rows.append({"id": str(store["_id"]), "name": name, "aliases": _store_aliases(name)})
    return sorted(rows, key=lambda r: r["name"].lower())


def _resolve_row_store(location: str, stores: List[dict], default_store: Optional[dict]) -> tuple:
    """Returns (store_or_None, needs_default: bool, error: str|None).
    store is None means "central only" for this row."""
    if location:
        if _is_central_label(location):
            return None, False, None
        matched = _match_store(location, stores)
        if matched:
            return matched, False, None
        if default_store:
            return default_store, False, None
        return None, True, f"Location '{location}' doesn't match any known store."
    if default_store:
        return default_store, False, None
    return None, True, None  # no location column at all, no default picked yet — resolved later


def _validate_rows(raw_rows: List[dict], existing_by_barcode: dict, stores: List[dict], default_store: Optional[dict]) -> List[dict]:
    """Pure validation, no DB writes — preview and commit share this so they
    always agree on what's valid."""
    seen_keys: set = set()
    rows: List[dict] = []

    for i, raw in enumerate(raw_rows):
        row_no = i + 2  # header is row 1
        errors: List[str] = []

        barcode = raw["barcode"]
        if not barcode:
            errors.append("Barcode / Item Code is required.")

        qty = _to_float(raw["qty_raw"], None)
        if qty is None:
            errors.append("Quantity must be a number.")
            qty = 0.0
        elif qty <= 0:
            errors.append("Quantity must be greater than zero.")

        cost_price = _to_float(raw["cost_raw"], 0.0) or 0.0
        mrp = _to_float(raw["mrp_raw"], 0.0) or 0.0

        existing = existing_by_barcode.get(barcode)
        is_new_product = existing is None
        product_name = raw["product_name"] or (existing or {}).get("product_name") or barcode
        if is_new_product and not raw["product_name"]:
            errors.append("Product Name is required for a barcode that doesn't exist in the catalogue yet.")

        store, needs_default, store_error = _resolve_row_store(raw["location"], stores, default_store)
        if store_error:
            errors.append(store_error)

        dedup_key = f"{barcode}|{store['id'] if store else 'central'}"
        if barcode and dedup_key in seen_keys:
            errors.append("This barcode + store combination is duplicated within this file — combine into one row.")
        seen_keys.add(dedup_key)

        rows.append({
            "row_no": row_no,
            "barcode": barcode,
            "product_name": product_name,
            "qty": qty,
            "cost_price": cost_price if is_new_product else float((existing or {}).get("cost_price") or 0),
            "mrp": mrp if is_new_product else float((existing or {}).get("mrp") or 0),
            "uom": raw["uom"] or "pcs",
            "division": raw["division"],
            "section": raw["section"],
            "department": raw["department"],
            "hsn_code": raw["hsn_code"],
            "location": raw["location"],
            "store_id": store["id"] if store else None,
            "store_name": store["name"] if store else CENTRAL_LABEL,
            "needs_default_store": needs_default,
            "is_new_product": is_new_product,
            "errors": errors,
        })

    return rows


def _build_summary(rows: List[dict]) -> dict:
    """Groups valid rows by (store, product) for the pre-commit breakdown,
    plus each product's running central-warehouse total (every valid row
    counts toward central, regardless of which store — or none — it's for)."""
    by_store: Dict[str, dict] = {}
    central_by_barcode: Dict[str, dict] = {}

    for row in rows:
        if row["errors"]:
            continue
        store_key = row["store_id"] or "central"
        store_name = row["store_name"]
        bucket = by_store.setdefault(store_key, {"store_name": store_name, "items": [], "total_qty": 0.0})
        bucket["items"].append({"barcode": row["barcode"], "product_name": row["product_name"], "qty": row["qty"]})
        bucket["total_qty"] += row["qty"]

        central = central_by_barcode.setdefault(row["barcode"], {"product_name": row["product_name"], "qty": 0.0})
        central["qty"] += row["qty"]

    return {
        "by_store": [
            {"store_id": key if key != "central" else None, "store_name": v["store_name"], "items": v["items"], "total_qty": v["total_qty"]}
            for key, v in by_store.items()
        ],
        "central_total_by_product": [
            {"barcode": bc, "product_name": v["product_name"], "qty": v["qty"]} for bc, v in central_by_barcode.items()
        ],
        "central_grand_total": sum(v["qty"] for v in central_by_barcode.values()),
    }


async def _resolve_default_store(tenant_id: str, store_id: str, stores: List[dict]) -> Optional[dict]:
    if not store_id:
        return None
    if not ObjectId.is_valid(store_id):
        raise HTTPException(status_code=400, detail="Invalid store_id.")
    for store in stores:
        if store["id"] == store_id:
            return store
    raise HTTPException(status_code=404, detail="Store not found for this tenant.")


class CommitRow(BaseModel):
    barcode: str
    product_name: str = ""
    qty: float
    cost_price: float = 0.0
    mrp: float = 0.0
    uom: str = "pcs"
    division: str = ""
    section: str = ""
    department: str = ""
    hsn_code: str = ""
    location: str = ""


class CommitPayload(BaseModel):
    default_store_id: Optional[str] = None
    rows: List[CommitRow]


@router.get("/template")
async def download_template():
    csv_text = ",".join(TEMPLATE_COLUMNS) + "\n"
    return StreamingResponse(
        io.BytesIO(csv_text.encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=stock-intake-template.csv"},
    )


@router.get("/stores")
async def list_stores(ctx: dict = Depends(get_hq_tenant)):
    stores = await _tenant_stores(ctx["tenant_id"])
    return {"stores": [{"id": s["id"], "name": s["name"]} for s in stores]}


@router.post("/preview")
async def preview_stock_intake(file: UploadFile = File(...), ctx: dict = Depends(get_hq_tenant)):
    content = await file.read()
    raw_rows = _parse_upload(file.filename, content)
    if not raw_rows:
        raise HTTPException(status_code=400, detail="This file has no data rows.")

    barcodes = list({r["barcode"] for r in raw_rows if r["barcode"]})
    existing_by_barcode = await _existing_products_by_barcode(ctx["tenant_id"], barcodes)
    stores = await _tenant_stores(ctx["tenant_id"])
    rows = _validate_rows(raw_rows, existing_by_barcode, stores, default_store=None)
    valid_count = sum(1 for r in rows if not r["errors"])
    needs_default_store = any(r["needs_default_store"] and not r["errors"] for r in rows)

    return {
        "status": "success",
        "total_rows": len(rows),
        "valid_rows": valid_count,
        "error_rows": len(rows) - valid_count,
        "needs_default_store": needs_default_store,
        "rows": rows,
        "stores": [{"id": s["id"], "name": s["name"]} for s in stores],
        "summary": _build_summary(rows),
    }


class ResolvePayload(BaseModel):
    default_store_id: Optional[str] = None
    rows: List[CommitRow]


@router.post("/resolve")
async def resolve_stock_intake(payload: ResolvePayload, ctx: dict = Depends(get_hq_tenant)):
    """Re-validates the already-previewed rows against a chosen default
    store, WITHOUT writing anything — lets the screen show an up to date
    'which store gets what, plus central HQ totals' breakdown the moment a
    default store is picked, before the caller can commit."""
    tenant_id = ctx["tenant_id"]
    stores = await _tenant_stores(tenant_id)
    default_store = await _resolve_default_store(tenant_id, payload.default_store_id or "", stores)

    raw_rows = [{
        "barcode": r.barcode, "product_name": r.product_name, "qty_raw": r.qty, "cost_raw": r.cost_price,
        "mrp_raw": r.mrp, "uom": r.uom, "division": r.division, "section": r.section,
        "department": r.department, "hsn_code": r.hsn_code, "location": r.location,
    } for r in payload.rows]
    barcodes = list({r["barcode"] for r in raw_rows if r["barcode"]})
    existing_by_barcode = await _existing_products_by_barcode(tenant_id, barcodes)
    rows = _validate_rows(raw_rows, existing_by_barcode, stores, default_store)
    valid_count = sum(1 for r in rows if not r["errors"])
    needs_default_store = any(r["needs_default_store"] and not r["errors"] for r in rows)

    return {
        "status": "success",
        "valid_rows": valid_count,
        "error_rows": len(rows) - valid_count,
        "needs_default_store": needs_default_store,
        "rows": rows,
        "summary": _build_summary(rows),
    }


@router.post("/commit")
async def commit_stock_intake(payload: CommitPayload, ctx: dict = Depends(get_hq_tenant)):
    if not payload.rows:
        raise HTTPException(status_code=400, detail="No rows to import.")

    tenant_id = ctx["tenant_id"]
    stores = await _tenant_stores(tenant_id)
    default_store = await _resolve_default_store(tenant_id, payload.default_store_id or "", stores)

    raw_rows = [{
        "barcode": r.barcode, "product_name": r.product_name, "qty_raw": r.qty, "cost_raw": r.cost_price,
        "mrp_raw": r.mrp, "uom": r.uom, "division": r.division, "section": r.section,
        "department": r.department, "hsn_code": r.hsn_code, "location": r.location,
    } for r in payload.rows]
    barcodes = list({r["barcode"] for r in raw_rows if r["barcode"]})
    existing_by_barcode = await _existing_products_by_barcode(tenant_id, barcodes)
    validated = _validate_rows(raw_rows, existing_by_barcode, stores, default_store)

    if any(r["needs_default_store"] and not r["errors"] for r in validated):
        raise HTTPException(
            status_code=400,
            detail="Some rows have no store location and no default store was chosen — pick a default store and resubmit.",
        )

    batch_id = uuid.uuid4().hex
    now = datetime.utcnow()
    applied = 0
    created_products: List[str] = []
    skipped_rows = []
    units_used = []

    for row in validated:
        if row["errors"]:
            skipped_rows.append({"row_no": row["row_no"], "barcode": row["barcode"], "errors": row["errors"]})
            continue

        barcode = row["barcode"]
        if row["is_new_product"] and barcode not in existing_by_barcode:
            sku = await generate_base_sku(row["division"], row["product_name"], tenant_id)
            new_doc = {
                "product_name": row["product_name"], "division": row["division"], "section": row["section"],
                "department": row["department"], "hsn_code": row["hsn_code"], "gst_rate": 0.0, "cgst_rate": 0.0,
                "sgst_rate": 0.0, "igst_rate": 0.0, "sku": sku, "barcode": barcode,
                "cost_price": row["cost_price"], "mrp": row["mrp"], "selling_price": row["mrp"] or row["cost_price"],
                "quantity": 0.0, "unit": row["uom"] or "pcs", "description": "", "specification": "",
                "has_variants": False, "variant_type": "none", "variants": [], "images": [],
                "created_at": now, "created_by": "ADMIN", "vendor_id": None, "vendor_name": "",
                "tenant_id": tenant_id, "source": "store_stock_intake", "stock_intake_batch_id": batch_id,
            }
            await product_collection.insert_one(new_doc)
            existing_by_barcode[barcode] = new_doc
            created_products.append(barcode)
            units_used.append(row["uom"] or "pcs")

        description = row["product_name"]

        # Central / HQ warehouse — every valid row counts toward this,
        # additive, never overwritten.
        await inventory_collection.update_one(
            {"tenant_id": tenant_id, "barcode": barcode},
            {
                "$inc": {"stockQty": row["qty"]},
                "$set": {
                    "tenant_id": tenant_id, "barcode": barcode, "description": description,
                    "source": "store_stock_intake", "stock_intake_batch_id": batch_id, "updatedAt": now,
                },
                "$setOnInsert": {"createdAt": now},
            },
            upsert=True,
        )

        # The row's resolved store (or no store, if it's a central-only row) —
        # additive, never overwritten.
        if row["store_id"]:
            await store_stock_collection.update_one(
                {"tenant_id": tenant_id, "barcode": barcode, "store_id": row["store_id"]},
                {
                    "$inc": {"stockQty": row["qty"]},
                    "$set": {
                        "tenant_id": tenant_id, "barcode": barcode, "store_id": row["store_id"], "store_name": row["store_name"],
                        "description": description, "source": "store_stock_intake",
                        "stock_intake_batch_id": batch_id, "updatedAt": now,
                    },
                    "$setOnInsert": {"createdAt": now},
                },
                upsert=True,
            )

        applied += 1

    if units_used:
        await _remember_custom_units(tenant_id, units_used)

    return {
        "status": "success",
        "stock_intake_batch_id": batch_id,
        "applied": applied,
        "created_products": created_products,
        "skipped": len(skipped_rows),
        "skipped_rows": skipped_rows,
        "summary": _build_summary(validated),
    }
