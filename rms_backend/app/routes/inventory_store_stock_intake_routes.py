"""
inventory_store_stock_intake_routes.py
=======================================
Optional, additional way to bring NEW stock into RMS: upload a spreadsheet in
the same column shape as the Forecast & Analytics "Stock Snapshot" file
(barcode/item code + a closing-quantity column), pick ONE destination store,
and the quantity in each row is ADDED — never set/overwritten — to BOTH:

  * inventory_collection       (central / HQ warehouse stock)
  * store_stock_collection     (the chosen store's stock)

so the item is immediately sellable at that store's Cashier POS, while also
showing up in central warehouse totals.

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
from typing import List, Optional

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

TEMPLATE_COLUMNS = ["BARCODE", "PRODUCT_NAME", "CLOSING_QTY", "COST_PRICE", "MRP", "DIVISION", "SECTION", "DEPARTMENT"]

# Flexible header matching — same spirit as the Stock Snapshot file and the
# other importers in this app, so a retailer's existing export (barcode +
# item name + a closing-quantity column) can usually be dropped in as-is.
_BARCODE_HEADERS = {"barcode", "itemcode", "item_code", "code", "ean", "upc"}
_NAME_HEADERS = {"productname", "product_name", "itemname", "item_name", "description", "name"}
_QTY_HEADERS = {"closingqty", "closing_qty", "qty", "quantity", "openingqty", "opening_qty", "stockqty", "stock_qty"}
_COST_HEADERS = {"costprice", "cost_price", "standardrate", "standard_rate", "rate", "lastinwardrate", "last_inward_rate"}
_MRP_HEADERS = {"mrp", "rsp"}
_DIVISION_HEADERS = {"division"}
_SECTION_HEADERS = {"section"}
_DEPARTMENT_HEADERS = {"department"}


def _key(value) -> str:
    return str(value or "").strip().lower().replace(" ", "").replace("_", "")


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
    raw_columns = list(df.columns)
    keyed = {_key(c): c for c in raw_columns}

    def pick(aliases: set) -> Optional[str]:
        for alias in aliases:
            if alias in keyed:
                return keyed[alias]
        return None

    barcode_col = pick(_BARCODE_HEADERS)
    if not barcode_col:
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
    division_col = pick(_DIVISION_HEADERS)
    section_col = pick(_SECTION_HEADERS)
    department_col = pick(_DEPARTMENT_HEADERS)

    rows = []
    for _, raw in df.iterrows():
        rows.append({
            "barcode": str(raw.get(barcode_col) or "").strip(),
            "product_name": str(raw.get(name_col) or "").strip() if name_col else "",
            "qty_raw": raw.get(qty_col) if qty_col else "",
            "cost_raw": raw.get(cost_col) if cost_col else "",
            "mrp_raw": raw.get(mrp_col) if mrp_col else "",
            "division": str(raw.get(division_col) or "").strip() if division_col else "",
            "section": str(raw.get(section_col) or "").strip() if section_col else "",
            "department": str(raw.get(department_col) or "").strip() if department_col else "",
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


def _validate_rows(raw_rows: List[dict], existing_by_barcode: dict) -> List[dict]:
    """Pure validation, no DB writes — preview and commit share this so they
    always agree on what's valid."""
    seen_barcodes: set = set()
    rows: List[dict] = []

    for i, raw in enumerate(raw_rows):
        row_no = i + 2  # header is row 1
        errors: List[str] = []

        barcode = raw["barcode"]
        if not barcode:
            errors.append("Barcode is required.")
        elif barcode in seen_barcodes:
            errors.append(f"Barcode '{barcode}' is duplicated within this file.")
        seen_barcodes.add(barcode)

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

        rows.append({
            "row_no": row_no,
            "barcode": barcode,
            "product_name": product_name,
            "qty": qty,
            "cost_price": cost_price if is_new_product else float((existing or {}).get("cost_price") or 0),
            "mrp": mrp if is_new_product else float((existing or {}).get("mrp") or 0),
            "division": raw["division"],
            "section": raw["section"],
            "department": raw["department"],
            "is_new_product": is_new_product,
            "errors": errors,
        })

    return rows


async def _resolve_store(tenant_id: str, store_id: str) -> dict:
    if not store_id:
        raise HTTPException(status_code=400, detail="store_id is required — choose which store this stock is for.")
    if not ObjectId.is_valid(store_id):
        raise HTTPException(status_code=400, detail="Invalid store_id.")
    store = await stores_collection.find_one({"_id": ObjectId(store_id), "tenant_id": tenant_id})
    if not store:
        raise HTTPException(status_code=404, detail="Store not found for this tenant.")
    return {"id": str(store["_id"]), "name": store.get("name") or "Store"}


class CommitRow(BaseModel):
    barcode: str
    product_name: str = ""
    qty: float
    cost_price: float = 0.0
    mrp: float = 0.0
    division: str = ""
    section: str = ""
    department: str = ""


class CommitPayload(BaseModel):
    store_id: str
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
    rows = []
    async for store in stores_collection.find(
        {"tenant_id": ctx["tenant_id"], "active": {"$ne": False}}, {"name": 1}
    ):
        rows.append({"id": str(store["_id"]), "name": store.get("name") or "Store"})
    return {"stores": sorted(rows, key=lambda r: r["name"].lower())}


@router.post("/preview")
async def preview_stock_intake(file: UploadFile = File(...), ctx: dict = Depends(get_hq_tenant)):
    content = await file.read()
    raw_rows = _parse_upload(file.filename, content)
    if not raw_rows:
        raise HTTPException(status_code=400, detail="This file has no data rows.")

    barcodes = list({r["barcode"] for r in raw_rows if r["barcode"]})
    existing_by_barcode = await _existing_products_by_barcode(ctx["tenant_id"], barcodes)
    rows = _validate_rows(raw_rows, existing_by_barcode)
    valid_count = sum(1 for r in rows if not r["errors"])

    return {
        "status": "success",
        "total_rows": len(rows),
        "valid_rows": valid_count,
        "error_rows": len(rows) - valid_count,
        "rows": rows,
    }


@router.post("/commit")
async def commit_stock_intake(payload: CommitPayload, ctx: dict = Depends(get_hq_tenant)):
    if not payload.rows:
        raise HTTPException(status_code=400, detail="No rows to import.")

    tenant_id = ctx["tenant_id"]
    store = await _resolve_store(tenant_id, payload.store_id)

    raw_rows = [{
        "barcode": r.barcode, "product_name": r.product_name, "qty_raw": r.qty, "cost_raw": r.cost_price,
        "mrp_raw": r.mrp, "division": r.division, "section": r.section, "department": r.department,
    } for r in payload.rows]
    barcodes = list({r["barcode"] for r in raw_rows if r["barcode"]})
    existing_by_barcode = await _existing_products_by_barcode(tenant_id, barcodes)
    validated = _validate_rows(raw_rows, existing_by_barcode)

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
                "department": row["department"], "hsn_code": "", "gst_rate": 0.0, "cgst_rate": 0.0,
                "sgst_rate": 0.0, "igst_rate": 0.0, "sku": sku, "barcode": barcode,
                "cost_price": row["cost_price"], "mrp": row["mrp"], "selling_price": row["mrp"] or row["cost_price"],
                "quantity": 0.0, "unit": "pcs", "description": "", "specification": "",
                "has_variants": False, "variant_type": "none", "variants": [], "images": [],
                "created_at": now, "created_by": "ADMIN", "vendor_id": None, "vendor_name": "",
                "tenant_id": tenant_id, "source": "store_stock_intake", "stock_intake_batch_id": batch_id,
            }
            await product_collection.insert_one(new_doc)
            existing_by_barcode[barcode] = new_doc
            created_products.append(barcode)
            units_used.append("pcs")

        description = row["product_name"]

        # Central / HQ warehouse — additive, never overwritten.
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

        # The chosen store — additive, never overwritten.
        await store_stock_collection.update_one(
            {"tenant_id": tenant_id, "barcode": barcode, "store_id": store["id"]},
            {
                "$inc": {"stockQty": row["qty"]},
                "$set": {
                    "tenant_id": tenant_id, "barcode": barcode, "store_id": store["id"], "store_name": store["name"],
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
        "store": store,
        "applied": applied,
        "created_products": created_products,
        "skipped": len(skipped_rows),
        "skipped_rows": skipped_rows,
    }
