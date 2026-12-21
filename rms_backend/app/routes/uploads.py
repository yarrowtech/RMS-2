


from fastapi import APIRouter, Depends, UploadFile, File, HTTPException, Query, BackgroundTasks
from fastapi.responses import JSONResponse, FileResponse
from fastapi.encoders import jsonable_encoder
from motor.motor_asyncio import AsyncIOMotorClient
from openpyxl import load_workbook
import pandas as pd
from typing import Any, Dict, Iterator, List, Optional
from datetime import datetime, timedelta
import hashlib
import asyncio
import json
import re
import os
from pathlib import Path
from uuid import uuid4
from dotenv import load_dotenv

from .forecast_analytics_routes import _require_forecast_context
from .auth_routes import get_current_superadmin
from ..db import (
    product_collection as live_product_collection,
    sales_collection as live_sales_collection,
    inventory_collection as live_inventory_collection,
    store_stock_collection as live_store_stock_collection,
    stores_collection as live_stores_collection,
)

load_dotenv()

# Every route here reads/writes forecast_db directly with no tenant_id field
# at all — this was previously reachable with no login whatsoever. Gating at
# the router level (same Forecast & Analytics check every other forecast
# endpoint already uses) closes that without having to touch each route.
router = APIRouter(prefix="/api/upload", tags=["Upload"], dependencies=[Depends(_require_forecast_context)])

MAIN_MONGO_URI     = os.getenv("MONGODB_URI")
MAIN_DB_NAME       = os.getenv("MONGODB_DB")
FORECAST_MONGO_URI = os.getenv("FORECAST_MONGO_URI")
FORECAST_DB_NAME   = os.getenv("FORECAST_DB", "rms_forecast")

if not FORECAST_MONGO_URI:
    raise RuntimeError("❌ FORECAST_MONGO_URI not found — check your .env placement!")

main_client     = AsyncIOMotorClient(MAIN_MONGO_URI)
forecast_client = AsyncIOMotorClient(FORECAST_MONGO_URI)
main_db         = main_client[MAIN_DB_NAME]
forecast_db     = forecast_client[FORECAST_DB_NAME]

UPLOAD_DIR = Path("uploaded_files").resolve()
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_READ_SIZE = 1024 * 1024
DATAFRAME_CHUNK_SIZE = max(100, int(os.getenv("UPLOAD_ROW_CHUNK_SIZE", "5000")))
MAX_UPLOAD_BYTES = max(1, int(os.getenv("MAX_UPLOAD_MB", "200"))) * 1024 * 1024
UPLOAD_JOB_LOCK = asyncio.Semaphore(1)


# ══════════════════════════════════════════════════════════
#  HELPERS
# ══════════════════════════════════════════════════════════

def norm_text(val) -> str:
    """Uppercase + strip + collapse spaces. Returns '' for nulls."""
    if val is None:
        return ""
    s = str(val).strip()
    if s.lower() in ("nan", "none", ""):
        return ""
    return " ".join(s.upper().split())


def normalize_column_name(value) -> str:
    return re.sub(r"[^A-Z0-9]+", "", str(value or "").strip().upper())


def sheet_matches_required(headers, required_groups=None) -> bool:
    if not required_groups:
        return False
    header_set = {normalize_column_name(header) for header in headers}
    return all(any(normalize_column_name(alias) in header_set for alias in group) for group in required_groups)


def _sheet_header(ws):
    """Return the first plausible header without materialising the worksheet."""
    for row_index, row in enumerate(ws.iter_rows(values_only=True)):
        if row and sum(1 for cell in row if cell not in (None, "")) >= 4:
            headers = [str(cell).strip() if cell else f"COL_{j}" for j, cell in enumerate(row)]
            return row_index, headers
    return None, None


def iter_excel_or_csv(
    file_path: str, filename: str, required_groups=None,
    chunk_size: int = DATAFRAME_CHUNK_SIZE,
) -> Iterator[pd.DataFrame]:
    """Yield normalized DataFrames while keeping memory bounded."""
    fname = (filename or "").lower()
    try:
        if fname.endswith(".csv"):
            for df in pd.read_csv(file_path, chunksize=chunk_size):
                df.columns = [normalize_column_name(c) for c in df.columns]
                df.attrs["selected_sheet"] = "CSV"
                yield df
            return

        wb = load_workbook(file_path, read_only=True, data_only=True)
        try:
            selected_ws = None
            header_row_idx = None
            headers = None
            active_fallback = None
            for ws in wb.worksheets:
                candidate_idx, candidate_headers = _sheet_header(ws)
                if ws == wb.active:
                    active_fallback = (ws, candidate_idx, candidate_headers)
                if candidate_headers and sheet_matches_required(candidate_headers, required_groups):
                    selected_ws, header_row_idx, headers = ws, candidate_idx, candidate_headers
                    break

            if selected_ws is None and active_fallback and active_fallback[2]:
                selected_ws, header_row_idx, headers = active_fallback
            if selected_ws is None or headers is None:
                raise HTTPException(status_code=400, detail="No valid header row found")

            normalized_headers = [normalize_column_name(header) for header in headers]
            rows = []
            for row_index, row in enumerate(selected_ws.iter_rows(values_only=True)):
                if row_index <= header_row_idx:
                    continue
                rows.append(row)
                if len(rows) >= chunk_size:
                    df = pd.DataFrame(rows, columns=normalized_headers)
                    df.attrs["selected_sheet"] = selected_ws.title
                    yield df
                    rows = []
            if rows:
                df = pd.DataFrame(rows, columns=normalized_headers)
                df.attrs["selected_sheet"] = selected_ws.title
                yield df
        finally:
            wb.close()

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"File read error ({filename}): {e}")

async def insert_to_mongo(df: pd.DataFrame, collection: str, tenant_id: str, upload_id: Optional[str] = None) -> int:
    if df.empty:
        return 0

    df = df.copy()
    hash_columns = sorted(column for column in df.columns if column != "_row_hash")

    def row_fingerprint(row) -> str:
        # Length-prefix every value so combinations such as AB+C and A+BC
        # can never produce the same input string.
        parts = []
        for column in hash_columns:
            value = "" if pd.isna(row[column]) else str(row[column])
            parts.append(f"{column}:{len(value)}:{value}")
        return hashlib.md5("|".join(parts).encode("utf-8")).hexdigest()

    df["_row_hash"] = df.apply(row_fingerprint, axis=1)

    coll = forecast_db[collection]
    await coll.create_index([("tenant_id", 1), ("_row_hash", 1)])

    # Dedup is scoped per tenant — two tenants uploading an identical-looking
    # row (same store/date/qty) must not make tenant B's row silently vanish
    # as a "duplicate" of tenant A's.
    hashes = df["_row_hash"].dropna().unique().tolist()
    existing = set()
    chunk_size = 1000
    for start in range(0, len(hashes), chunk_size):
        chunk = hashes[start:start + chunk_size]
        cursor = coll.find({"tenant_id": tenant_id, "_row_hash": {"$in": chunk}}, {"_row_hash": 1})
        async for doc in cursor:
            if "_row_hash" in doc:
                existing.add(doc["_row_hash"])

    new_df = df[~df["_row_hash"].isin(existing)].drop_duplicates(subset=["_row_hash"])
    if new_df.empty:
        return 0

    records = new_df.where(pd.notnull(new_df), None).to_dict(orient="records")
    for record in records:
        record["tenant_id"] = tenant_id
        if upload_id:
            record["_upload_id"] = upload_id
    inserted = 0
    for start in range(0, len(records), chunk_size):
        batch = records[start:start + chunk_size]
        if not batch:
            continue
        result = await coll.insert_many(batch, ordered=False)
        inserted += len(result.inserted_ids)
    return inserted



def upload_target(filename: str, upload_type: str) -> Path:
    safe_name = Path(filename or "upload").name.replace("\\", "_").replace("/", "_")
    stored_name = f"{upload_type}_{datetime.utcnow().strftime('%Y%m%d%H%M%S')}_{uuid4().hex}_{safe_name}"
    target = (UPLOAD_DIR / stored_name).resolve()
    if UPLOAD_DIR not in target.parents and target != UPLOAD_DIR:
        raise HTTPException(status_code=400, detail="Invalid upload filename")
    return target


async def save_upload_stream(file: UploadFile, upload_type: str) -> str:
    """Copy an upload in small blocks instead of retaining it in RAM."""
    target = upload_target(file.filename, upload_type)
    size = 0
    try:
        with target.open("wb") as output:
            while chunk := await file.read(UPLOAD_READ_SIZE):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=f"File exceeds the {MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit",
                    )
                output.write(chunk)
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return str(target)


# ══════════════════════════════════════════════════════════
#  SALES UPLOAD
#
#  Actual Excel columns (confirmed from real file):
#  "Bill Date"           → BILLDATE         → DATE
#  "Store"               → STORE            → STORE
#  "Bill Qty"            → BILLQTY          → BILLQTY
#  "Cat-1 (Design No.)"  → CAT1(DESIGNNO.)  → CAT1
#  "Cat-2 (Brand)"       → CAT2(BRAND)      → CAT2
#  "Cat-3 (Style)"       → CAT3(STYLE)      → CAT3
#  "Cat-4 (Plane,F/S,H/S)"→CAT4(PLANE,F/S,H/S) → CAT4
#  "Cat-5 (Size)"        → CAT5(SIZE)       → CAT5
#  "Ageing"              → AGEING           → CATEGORY6
#  "Std Rate"            → STDRATE          → STANDARDRATE
# ══════════════════════════════════════════════════════════

async def upload_sales(files: List[UploadFile], tenant_id: str):
    required = ["STORE", "DIVISION", "SECTION", "DEPARTMENT", "VENDOR", "BILLQTY"]
    optional = ["CAT1", "CAT2", "CAT3", "CAT4", "CAT5", "CATEGORY6", "RSP", "STANDARDRATE"]
    identity_fields = ["BILLNO", "BARCODE", "ITEMCODE", "SKU", "LINENO"]
    aliases = {
        "STORE": ["STORE", "STORENAME"], "DIVISION": ["DIVISION", "DVN"],
        "SECTION": ["SECTION"], "DEPARTMENT": ["DEPARTMENT", "DEPT"],
        "VENDOR": ["VENDOR", "SUPPLIER"], "BILLQTY": ["BILLQTY", "BILLQUANTITY"],
        "DATE": ["BILLDATE", "DATE"], "CAT1": ["CAT1(DESIGNNO.)", "CAT1DESIGNNO", "CAT1"],
        "CAT2": ["CAT2(BRAND)", "CAT2BRAND", "CAT2"], "CAT3": ["CAT3(STYLE)", "CAT3STYLE", "CAT3"],
        "CAT4": ["CAT4(PLANE,F/S,H/S)", "CAT4PLANEFSHS", "CAT4PLANE", "CAT4"],
        "CAT5": ["CAT5(SIZE)", "CAT5SIZE", "CAT5"], "CATEGORY6": ["AGEING", "CATEGORY6", "CAT6"],
        "RSP": ["RSP", "SELLINGPRICE"], "STANDARDRATE": ["STDRATE", "STANDARDRATE"],
        "BILLNO": ["BILLNO", "BILLNUMBER", "INVOICENO", "INVOICENUMBER", "RECEIPTNO"],
        "BARCODE": ["BARCODE", "EAN", "UPC"], "ITEMCODE": ["ITEMCODE", "PRODUCTCODE"],
        "SKU": ["SKU", "SKUCODE"], "LINENO": ["LINENO", "LINENUMBER", "SRNO", "SERIALNO"],
    }
    required_groups = [aliases[name] for name in required]
    total_rows = 0
    total_processed = 0

    def clean_category(value):
        if value is None or hasattr(value, "year"):
            return ""
        text = str(value).strip()
        if text.lower() in ("nan", "none", ""):
            return ""
        try:
            float(text)
            return ""
        except ValueError:
            pass
        if len(text) >= 8 and text[4] == "-" and text[7] == "-":
            return ""
        return " ".join(text.upper().split())

    for file in files:
        upload_id = uuid4().hex
        saved_path = await save_upload_stream(file, "sales")
        file_inserted = 0
        file_processed = 0
        selected_sheet = ""
        detected_columns = []
        chunks_seen = 0
        source_row_offset = 0
        for df in iter_excel_or_csv(saved_path, file.filename, required_groups):
            chunks_seen += 1
            selected_sheet = selected_sheet or df.attrs.get("selected_sheet", "")
            source_rows = len(df)
            df["_SOURCE_ROW"] = range(source_row_offset + 1, source_row_offset + source_rows + 1)
            source_row_offset += source_rows
            rename_map = {}
            for standard, choices in aliases.items():
                for choice in choices:
                    normalized = normalize_column_name(choice)
                    if normalized in df.columns and standard not in rename_map.values():
                        rename_map[normalized] = standard
                        break
            df.rename(columns=rename_map, inplace=True)
            missing = [name for name in required if name not in df.columns]
            if missing:
                raise HTTPException(status_code=400, detail={"message": "Sales upload missing required columns", "missing_columns": missing, "detected_columns": df.columns.tolist(), "selected_sheet": selected_sheet})
            keep = required + ["DATE", "ISVOID", "_SOURCE_ROW"]
            keep += [name for name in optional + identity_fields if name in df.columns]
            df = df[[name for name in keep if name in df.columns]].copy()
            if "ISVOID" in df.columns:
                df = df[df["ISVOID"].apply(lambda value: str(value).strip().upper() not in ("YES", "TRUE", "1", "Y"))].drop(columns=["ISVOID"])
            for name in ["STORE", "DIVISION", "SECTION", "DEPARTMENT", "VENDOR"]:
                df[name] = df[name].apply(norm_text)
            for name in identity_fields:
                if name in df.columns:
                    df[name] = df[name].apply(norm_text)
            for name in ["CAT1", "CAT2", "CAT3", "CAT4", "CAT5", "CATEGORY6"]:
                if name in df.columns:
                    df[name] = df[name].apply(clean_category)
            if "DATE" in df.columns:
                df["DATE"] = pd.to_datetime(df["DATE"], errors="coerce", dayfirst=True)
                df = df.dropna(subset=["DATE"])
                df["DATE"] = df["DATE"].apply(lambda value: value.to_pydatetime())
            df["BILLQTY"] = pd.to_numeric(df["BILLQTY"], errors="coerce").fillna(0)
            file_processed += len(df)
            detected_columns = detected_columns or df.columns.tolist()
            file_inserted += await insert_to_mongo(df, "sales_data", tenant_id, upload_id)
        if chunks_seen == 0:
            Path(saved_path).unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=f"No data rows found in {file.filename}")
        total_rows += file_inserted
        total_processed += file_processed
        await forecast_db["uploaded_files"].insert_one({
            "tenant_id": tenant_id,
            "filename": file.filename, "collection": "sales_data", "inserted_rows": file_inserted,
            "processed_rows": file_processed, "upload_id": upload_id,
            "type": "sales", "selected_sheet": selected_sheet, "detected_columns": detected_columns,
            "file_path": saved_path, "content_type": file.content_type, "uploaded_at": datetime.utcnow(),
        })
        print(f"Sales inserted in {chunks_seen} chunks: {file_inserted} from {file.filename}")

    return JSONResponse({
        "status": "success", "count": total_rows, "inserted_rows": total_rows,
        "processed_rows": total_processed, "skipped_rows": max(0, total_processed - total_rows),
        "message": f"Sales upload completed. Processed {total_processed}, inserted {total_rows}, skipped {max(0, total_processed - total_rows)} duplicate rows.",
    })


# STOCK UPLOAD

# Confirmed godown keywords from real data
GODOWN_KEYWORDS = ["PACKAGE", "WAREHOUSE"]  # "WAREHOUSE" catches SEMI FRESH WAREHOUSE too

async def upload_stock(files: List[UploadFile], tenant_id: str):
    required = ["SOURCESITE", "DIVISION", "SECTION", "DEPARTMENT", "VENDOR", "CLOSINGQTY"]
    required_groups = [[name] for name in required]
    keep = [
        "SOURCESITE", "DIVISION", "SECTION", "DEPARTMENT", "VENDOR", "BARCODE", "ITEMCODE",
        "CATEGORY1", "CATEGORY2", "CATEGORY3", "CATEGORY4", "CATEGORY5", "CATEGORY6", "CAT6",
        "CLOSINGQTY", "STOCKASON",
    ]
    total_rows = 0
    total_processed = 0

    def classify_site(site: str):
        if not site:
            return "UNKNOWN", "UNKNOWN"
        return ("GODOWN", site) if any(keyword in site for keyword in GODOWN_KEYWORDS) else ("STORE", site)

    for file in files:
        upload_id = uuid4().hex
        saved_path = await save_upload_stream(file, "stock")
        file_inserted = 0
        file_processed = 0
        selected_sheet = ""
        detected_columns = []
        chunks_seen = 0
        for df in iter_excel_or_csv(saved_path, file.filename, required_groups):
            chunks_seen += 1
            selected_sheet = selected_sheet or df.attrs.get("selected_sheet", "")
            missing = [name for name in required if name not in df.columns]
            if missing:
                raise HTTPException(status_code=400, detail={"message": "Stock upload missing required columns", "missing_columns": missing, "detected_columns": df.columns.tolist(), "selected_sheet": selected_sheet})
            df = df[[name for name in keep if name in df.columns]].copy()
            for name in ["SOURCESITE", "DIVISION", "SECTION", "DEPARTMENT", "VENDOR"]:
                df[name] = df[name].apply(norm_text)
            for name in ["CATEGORY1", "CATEGORY2", "CATEGORY3", "CATEGORY4", "CATEGORY5", "CATEGORY6", "CAT6"]:
                if name in df.columns:
                    df[name] = df[name].apply(norm_text)
            if "STOCKASON" in df.columns:
                df["STOCKASON"] = pd.to_datetime(df["STOCKASON"], errors="coerce", dayfirst=True)
                df["STOCKASON"] = df["STOCKASON"].apply(lambda value: value.to_pydatetime() if pd.notnull(value) else None)
            df["CLOSINGQTY"] = pd.to_numeric(df["CLOSINGQTY"], errors="coerce").fillna(0)
            classified = df["SOURCESITE"].apply(classify_site)
            df["SOURCE_SITE"] = classified.apply(lambda value: value[0])
            df["SITE_NAME"] = classified.apply(lambda value: value[1])
            file_processed += len(df)
            detected_columns = detected_columns or df.columns.tolist()
            file_inserted += await insert_to_mongo(df, "stock_data", tenant_id, upload_id)
        if chunks_seen == 0:
            Path(saved_path).unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=f"No data rows found in {file.filename}")
        total_rows += file_inserted
        total_processed += file_processed
        await forecast_db["uploaded_files"].insert_one({
            "tenant_id": tenant_id,
            "filename": file.filename, "collection": "stock_data", "inserted_rows": file_inserted,
            "processed_rows": file_processed, "upload_id": upload_id,
            "type": "stock", "selected_sheet": selected_sheet, "detected_columns": detected_columns,
            "file_path": saved_path, "content_type": file.content_type, "uploaded_at": datetime.utcnow(),
        })
        print(f"Stock inserted in {chunks_seen} chunks: {file_inserted} from {file.filename}")

    return JSONResponse({
        "status": "success", "count": total_rows, "inserted_rows": total_rows,
        "processed_rows": total_processed, "skipped_rows": max(0, total_processed - total_rows),
        "message": f"Stock upload completed. Processed {total_processed}, inserted {total_rows}, skipped {max(0, total_processed - total_rows)} duplicate rows.",
    })


async def run_upload_job(job_id: str, upload_type: str, queued_files: list, tenant_id: str):
    async with UPLOAD_JOB_LOCK:
        await forecast_db["upload_jobs"].update_one(
            {"job_id": job_id},
            {"$set": {"status": "processing", "started_at": datetime.utcnow()}},
        )
        opened_files = []
        try:
            for queued in queued_files:
                handle = open(queued["path"], "rb")
                opened_files.append(handle)
                queued["upload"] = UploadFile(file=handle, filename=queued["filename"])
                queued["upload"].headers = {"content-type": queued.get("content_type") or "application/octet-stream"}

            uploads = [queued["upload"] for queued in queued_files]
            response = await (upload_sales(uploads, tenant_id) if upload_type == "sales" else upload_stock(uploads, tenant_id))
            result = json.loads(response.body.decode("utf-8"))
            await forecast_db["upload_jobs"].update_one(
                {"job_id": job_id},
                {"$set": {**result, "status": "completed", "completed_at": datetime.utcnow()}},
            )
        except Exception as exc:
            await forecast_db["upload_jobs"].update_one(
                {"job_id": job_id},
                {"$set": {"status": "failed", "error": str(exc), "completed_at": datetime.utcnow()}},
            )
        finally:
            for handle in opened_files:
                handle.close()
            for queued in queued_files:
                Path(queued["path"]).unlink(missing_ok=True)


async def queue_upload(files: List[UploadFile], upload_type: str, background_tasks: BackgroundTasks, tenant_id: str):
    job_id = uuid4().hex
    queued_files = []
    try:
        for file in files:
            queued_path = await save_upload_stream(file, f"queued_{upload_type}")
            queued_files.append({
                "path": queued_path, "filename": file.filename,
                "content_type": file.content_type,
            })
    except Exception:
        for queued in queued_files:
            Path(queued["path"]).unlink(missing_ok=True)
        raise

    await forecast_db["upload_jobs"].insert_one({
        "job_id": job_id, "tenant_id": tenant_id, "type": upload_type, "status": "queued",
        "filenames": [item["filename"] for item in queued_files],
        "created_at": datetime.utcnow(),
    })
    background_tasks.add_task(run_upload_job, job_id, upload_type, queued_files, tenant_id)
    return JSONResponse(
        status_code=202,
        content={"status": "queued", "job_id": job_id, "message": "Upload saved and queued for processing."},
    )


@router.post("/sales")
async def queue_sales_upload(
    background_tasks: BackgroundTasks, files: List[UploadFile] = File(...),
    ctx: Dict[str, Any] = Depends(_require_forecast_context),
):
    return await queue_upload(files, "sales", background_tasks, ctx["tenant_id"])


@router.post("/stock")
async def queue_stock_upload(
    background_tasks: BackgroundTasks, files: List[UploadFile] = File(...),
    ctx: Dict[str, Any] = Depends(_require_forecast_context),
):
    return await queue_upload(files, "stock", background_tasks, ctx["tenant_id"])


@router.get("/jobs/{job_id}")
async def get_upload_job(job_id: str, ctx: Dict[str, Any] = Depends(_require_forecast_context)):
    job = await forecast_db["upload_jobs"].find_one({"job_id": job_id, "tenant_id": ctx["tenant_id"]}, {"_id": 0})
    if not job:
        raise HTTPException(status_code=404, detail="Upload job not found")
    return jsonable_encoder(job)


# FILTER OPTIONS

STOCK_GAP_CENTRAL_LABEL = "Central Warehouse / HQ"


@router.get("/filters/options")
async def get_filter_options(ctx: Dict[str, Any] = Depends(_require_forecast_context)):
    """Stock Gap now reads the live system (sales_collection, product_collection,
    inventory_collection, store_stock_collection) instead of the separate
    manually-uploaded forecast_db -- these dropdown options come from the same
    live data the report itself now uses, not from a parallel dataset that may
    never have been uploaded or may be stale."""
    tenant_id = ctx["tenant_id"]
    try:
        def uniq(arr):
            return sorted(set(
                str(x).strip() for x in arr
                if x not in [None, "", "nan", "NAN", "None", "UNKNOWN"]
            ))

        stores      = [s.get("name") async for s in live_stores_collection.find({"tenant_id": tenant_id}, {"name": 1})]
        divisions   = await live_product_collection.distinct("division", {"tenant_id": tenant_id})
        sections    = await live_product_collection.distinct("section", {"tenant_id": tenant_id})
        departments = await live_product_collection.distinct("department", {"tenant_id": tenant_id})
        vendors     = await live_product_collection.distinct("vendor_name", {"tenant_id": tenant_id})

        cats = []
        for f in ["category1", "category2", "category3", "category4", "category5"]:
            cats += await live_product_collection.distinct(f, {"tenant_id": tenant_id})

        return {
            "stores":      [STOCK_GAP_CENTRAL_LABEL] + uniq(stores),
            "divisions":   uniq(divisions),
            "sections":    uniq(sections),
            "departments": uniq(departments),
            "vendors":     uniq(vendors),
            "categories":  uniq(cats),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ══════════════════════════════════════════════════════════
#  STOCK GAP — flat rows (reads the LIVE system, not the separate
#  manually-uploaded forecast_db)
#
#  Logic (unchanged from before, only the data source changed):
#  - STORE rows: one row per (store, division, section, department, vendor)
#      storeStock  = live stockQty from store_stock_collection
#      godownStock = live stockQty from inventory_collection (the
#                    tenant's central/no-store-scoped stock pool), shared
#                    across every store row for the same product combo
#      salesQty    = sum of sold qty from sales_collection in the date range
#      stockHolding = (salesQty / days_range) * holdingDays
#      variance     = storeStock - stockHolding
#
#  division/section/department come straight off each sale's line item;
#  vendor and the 5 category fields come from product_collection (joined
#  by barcode), since neither sales_collection items nor inventory/
#  store_stock docs carry those fields directly. Only 5 category levels
#  exist in product_collection (vs. 6 in the old forecast_db schema) --
#  category6 is always returned empty, an honest reflection of what data
#  actually exists rather than a fabricated 6th level.
#
#  Unlike the old forecast_db-based version, there's no STOCKASON
#  snapshot-date logic needed: stockQty here is always the single current
#  live number (Data Hub stock uploads overwrite it in place), not a
#  stack of historical snapshots to dedupe.
# ══════════════════════════════════════════════════════════

@router.get("/stock-gap")
async def stock_gap(
    fromDate:    str = Query(...),
    toDate:      str = Query(...),
    store:       str = Query("All"),
    division:    str = Query("All"),
    section:     str = Query("All"),
    department:  str = Query("All"),
    vendor:      str = Query("All"),
    category:    str = Query("All"),
    holdingDays: int = Query(45),
    ctx: Dict[str, Any] = Depends(_require_forecast_context),
):
    tenant_id = ctx["tenant_id"]
    try:
        dt_from    = datetime.strptime(fromDate, "%Y-%m-%d")
        dt_to      = datetime.strptime(toDate,   "%Y-%m-%d")
        days_range = (dt_to - dt_from).days + 1
        if days_range <= 0:
            raise HTTPException(status_code=400, detail="Invalid date range")

        def mlist(val: str) -> list:
            return [v.strip().upper() for v in val.split(",") if v.strip()]

        division_filter   = set(mlist(division))   if division   != "All" else None
        section_filter    = set(mlist(section))     if section    != "All" else None
        department_filter = set(mlist(department))  if department != "All" else None
        vendor_filter      = set(mlist(vendor))      if vendor     != "All" else None
        category_filter    = set(mlist(category))    if category   != "All" else None

        # ── Resolve store name filter -> store_id set (names are free text
        # on screen but the live system scopes stock/sales by store_id) ──
        stores_by_id:   Dict[str, str] = {}
        store_ids_filter: Optional[set] = None
        async for st in live_stores_collection.find({"tenant_id": tenant_id}, {"name": 1}):
            stores_by_id[str(st["_id"])] = st.get("name") or ""
        include_central_row = False
        if store != "All":
            wanted = set(mlist(store))
            include_central_row = norm_text(STOCK_GAP_CENTRAL_LABEL) in wanted
            store_ids_filter = {sid for sid, name in stores_by_id.items() if norm_text(name) in wanted}

        # ── Product lookup (barcode -> division/section/department/vendor/
        # categories) -- sales items already carry division/section/
        # department at time of sale, but vendor and categories only live
        # on the product itself, so every row still needs this join. ──
        products_by_barcode: Dict[str, dict] = {}
        async for p in live_product_collection.find(
            {"tenant_id": tenant_id},
            {"barcode": 1, "division": 1, "section": 1, "department": 1, "vendor_name": 1,
             "category1": 1, "category2": 1, "category3": 1, "category4": 1, "category5": 1},
        ):
            products_by_barcode[p.get("barcode")] = p

        def _row_cats(prod: dict) -> list:
            return [norm_text(prod.get(f"category{i}")) for i in range(1, 6)] + [""]

        def _passes_filters(div: str, sec: str, dept: str, ven: str, cats: list) -> bool:
            if division_filter is not None and div not in division_filter:
                return False
            if section_filter is not None and sec not in section_filter:
                return False
            if department_filter is not None and dept not in department_filter:
                return False
            if vendor_filter is not None and ven not in vendor_filter:
                return False
            if category_filter is not None and not (category_filter & set(cats)):
                return False
            return True

        # ────────────────────────────────────────────
        # 1. SALES -- key = (store_name, DIV, SEC, DEPT, VENDOR)
        # ────────────────────────────────────────────
        sales_match: dict = {
            "tenant_id": tenant_id, "type": "sale",
            "created_at": {"$gte": dt_from, "$lt": dt_to + timedelta(days=1)},
        }
        if store_ids_filter is not None:
            sales_match["store_id"] = {"$in": list(store_ids_filter)}

        sales_qty_map:  dict = {}   # (store, DIV, SEC, DEPT, VENDOR) -> qty
        sales_cats_map: dict = {}   # (store, DIV, SEC, DEPT, VENDOR) -> [c1..c6]

        async for sale in live_sales_collection.find(sales_match, {"store_id": 1, "store_name": 1, "items": 1}):
            site_name = norm_text(sale.get("store_name"))
            for item in sale.get("items", []):
                qty = abs(float(item.get("qty") or 0))
                if qty <= 0:
                    continue
                prod = products_by_barcode.get(item.get("barcode"), {})
                div  = norm_text(item.get("division") or prod.get("division"))
                sec  = norm_text(item.get("section") or prod.get("section"))
                dept = norm_text(item.get("department") or prod.get("department"))
                ven  = norm_text(prod.get("vendor_name"))
                cats = _row_cats(prod)
                if not _passes_filters(div, sec, dept, ven, cats):
                    continue
                key = (site_name, div, sec, dept, ven)
                sales_qty_map[key] = sales_qty_map.get(key, 0.0) + qty
                sales_cats_map[key] = cats

        print(f"Sales keys: {len(sales_qty_map)} | days={days_range} | holdingDays={holdingDays}")

        # ────────────────────────────────────────────
        # 2. STOCK
        #    store_map  : (store_name, DIV, SEC, DEPT, VENDOR) -> storeStock
        #    godown_map : (DIV, SEC, DEPT, VENDOR) -> central/godown-equivalent stock
        # ────────────────────────────────────────────
        store_map:  dict = {}
        godown_map: dict = {}

        store_stock_match: dict = {"tenant_id": tenant_id}
        if store_ids_filter is not None:
            store_stock_match["store_id"] = {"$in": list(store_ids_filter)}
        async for doc in live_store_stock_collection.find(store_stock_match, {"store_id": 1, "store_name": 1, "barcode": 1, "stockQty": 1}):
            prod = products_by_barcode.get(doc.get("barcode"), {})
            div, sec, dept = norm_text(prod.get("division")), norm_text(prod.get("section")), norm_text(prod.get("department"))
            ven  = norm_text(prod.get("vendor_name"))
            cats = _row_cats(prod)
            if not _passes_filters(div, sec, dept, ven, cats):
                continue
            site_name = norm_text(doc.get("store_name"))
            skey = (site_name, div, sec, dept, ven)
            store_map[skey] = store_map.get(skey, 0.0) + float(doc.get("stockQty") or 0)

        godown_cats_map: dict = {}
        async for doc in live_inventory_collection.find({"tenant_id": tenant_id}, {"barcode": 1, "stockQty": 1}):
            prod = products_by_barcode.get(doc.get("barcode"), {})
            div, sec, dept = norm_text(prod.get("division")), norm_text(prod.get("section")), norm_text(prod.get("department"))
            ven  = norm_text(prod.get("vendor_name"))
            cats = _row_cats(prod)
            if not _passes_filters(div, sec, dept, ven, cats):
                continue
            gkey = (div, sec, dept, ven)
            godown_map[gkey] = godown_map.get(gkey, 0.0) + float(doc.get("stockQty") or 0)
            godown_cats_map[gkey] = cats

        print(f"Store keys: {len(store_map)} | Godown keys: {len(godown_map)}")

        # ────────────────────────────────────────────
        # 3. BUILD RESULT -- one row per (store, DIV, SEC, DEPT, VENDOR),
        #    godownStock shared across every store row for the same combo
        # ────────────────────────────────────────────
        all_keys = set(sales_qty_map.keys()) | set(store_map.keys())

        result = []
        for key in all_keys:
            site_name, div, sec, dept, ven = key

            sq          = float(sales_qty_map.get(key, 0.0))
            st_qty      = float(store_map.get(key, 0.0))
            gd_qty      = float(godown_map.get((div, sec, dept, ven), 0.0))
            store_stock  = round(st_qty)        # integer — actual physical units
            godown_stock = round(gd_qty)        # integer — actual physical units
            total_stock  = store_stock + godown_stock
            sales_qty    = round(sq)            # integer — actual sold units
            cats         = sales_cats_map.get(key, ["", "", "", "", "", ""])

            # stockHolding = daily avg sales × holding days
            stock_holding = round((sq / days_range) * holdingDays) if days_range > 0 else 0
            # variance = storeStock - stockHolding (how overstocked/understocked the store is)
            variance      = store_stock - stock_holding

            result.append({
                "store":        site_name,
                "division":     div,
                "section":      sec,
                "department":   dept,
                "vendor":       ven,
                "category1":    cats[0],
                "category2":    cats[1],
                "category3":    cats[2],
                "category4":    cats[3],
                "category5":    cats[4],
                "category6":    cats[5],
                "salesQty":     sales_qty,
                "storeStock":   store_stock,
                "godownStock":  godown_stock,
                "totalStock":   total_stock,
                "stockHolding": stock_holding,
                "variance":     variance,
            })

        # "Central Warehouse / HQ" isn't a store — it never rings up a sale
        # and existing rows already carry its stock as the shared godownStock
        # column — but the filter now offers it as its own selectable entry
        # so central-only stock can be reviewed on its own, without it being
        # folded into every store's row. Only added when explicitly selected,
        # so the default ("All") report is completely unchanged.
        if include_central_row:
            for gkey, gd_qty in godown_map.items():
                div, sec, dept, ven = gkey
                godown_stock = round(gd_qty)
                cats = godown_cats_map.get(gkey, ["", "", "", "", "", ""])
                result.append({
                    "store":        STOCK_GAP_CENTRAL_LABEL,
                    "division":     div,
                    "section":      sec,
                    "department":   dept,
                    "vendor":       ven,
                    "category1":    cats[0],
                    "category2":    cats[1],
                    "category3":    cats[2],
                    "category4":    cats[3],
                    "category5":    cats[4],
                    "category6":    cats[5],
                    "salesQty":     0,
                    "storeStock":   godown_stock,
                    "godownStock":  godown_stock,
                    "totalStock":   godown_stock,
                    "stockHolding": 0,
                    "variance":     godown_stock,
                })

        # Sort by variance ascending — most understocked first
        result.sort(key=lambda x: x["variance"])
        print(f"Result rows: {len(result)}")
        return JSONResponse(content=jsonable_encoder(result))

    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))



# ══════════════════════════════════════════════════════════
#  DEBUG — inspect raw data for one product
# ══════════════════════════════════════════════════════════
@router.get("/debug/product", dependencies=[Depends(get_current_superadmin)])
async def debug_product(
    division:   str = Query(...),
    section:    str = Query(...),
    department: str = Query(...),
):
    # Raw sales docs — case-insensitive partial match
    sales_docs = await forecast_db["sales_data"].find({
        "DIVISION":   {"$regex": division, "$options": "i"},
        "SECTION":    {"$regex": section,  "$options": "i"},
        "DEPARTMENT": {"$regex": department, "$options": "i"},
    }).to_list(50)

    # Raw stock docs
    stock_docs = await forecast_db["stock_data"].find({
        "DIVISION":   {"$regex": division, "$options": "i"},
        "SECTION":    {"$regex": section,  "$options": "i"},
        "DEPARTMENT": {"$regex": department, "$options": "i"},
    }).to_list(50)

    sales_summary: dict = {}
    for r in sales_docs:
        k = f"{r.get('STORE')} | {r.get('VENDOR')}"
        sales_summary[k] = sales_summary.get(k, 0) + float(r.get("BILLQTY") or 0)

    stock_summary: dict = {}
    for s in stock_docs:
        k = f"{s.get('SITE_NAME')} | {s.get('SOURCE_SITE')} | {s.get('VENDOR')}"
        stock_summary[k] = stock_summary.get(k, 0) + float(s.get("CLOSINGQTY") or 0)

    return {
        "sales_total_docs": len(sales_docs),
        "stock_total_docs": len(stock_docs),
        "sales_by_store_vendor": sales_summary,
        "stock_by_site_source_vendor": stock_summary,
        "sample_sales_doc": {k: v for k, v in sales_docs[0].items() if k != "_id"} if sales_docs else {},
        "sample_stock_doc": {k: v for k, v in stock_docs[0].items() if k != "_id"} if stock_docs else {},
    }


@router.get("/debug/counts", dependencies=[Depends(get_current_superadmin)])
async def debug_counts():
    sales_count = await forecast_db["sales_data"].count_documents({})
    stock_count = await forecast_db["stock_data"].count_documents({})
    sales_sample = await forecast_db["sales_data"].find_one({})
    stock_sample = await forecast_db["stock_data"].find_one({})
    return {
        "sales_total": sales_count,
        "stock_total": stock_count,
        "sales_fields": list(sales_sample.keys()) if sales_sample else [],
        "stock_fields": list(stock_sample.keys()) if stock_sample else [],
        "sales_sample": {k: str(v) for k, v in sales_sample.items() if k != "_id"} if sales_sample else {},
        "stock_sample": {k: str(v) for k, v in stock_sample.items() if k != "_id"} if stock_sample else {},
    }

# ══════════════════════════════════════════════════════════
#  ONE-TIME MIGRATION: fix string dates
# ══════════════════════════════════════════════════════════

@router.post("/migrate/fix-dates", dependencies=[Depends(get_current_superadmin)])
async def migrate_fix_dates():
    fixed_s = fixed_st = errors = 0
    async for doc in forecast_db["sales_data"].find({"DATE": {"$type": "string"}}):
        try:
            parsed = pd.to_datetime(doc["DATE"], dayfirst=True).to_pydatetime()
            await forecast_db["sales_data"].update_one({"_id": doc["_id"]}, {"$set": {"DATE": parsed}})
            fixed_s += 1
        except Exception:
            errors += 1
    async for doc in forecast_db["stock_data"].find({"DATE": {"$type": "string"}}):
        try:
            parsed = pd.to_datetime(doc["DATE"], dayfirst=True).to_pydatetime()
            await forecast_db["stock_data"].update_one({"_id": doc["_id"]}, {"$set": {"DATE": parsed}})
            fixed_st += 1
        except Exception:
            errors += 1
    return {"status": "done", "fixed_sales": fixed_s, "fixed_stock": fixed_st, "errors": errors}


# ══════════════════════════════════════════════════════════
#  MISC
# ══════════════════════════════════════════════════════════

@router.get("/files")
async def list_uploaded_files(ctx: Dict[str, Any] = Depends(_require_forecast_context)):
    files = await forecast_db["uploaded_files"].find({"tenant_id": ctx["tenant_id"]}).sort("uploaded_at", -1).to_list(100)
    cleaned = []
    for doc in files:
        path = doc.get("file_path")
        downloadable = bool(path and Path(path).exists())
        cleaned.append({
            "id": str(doc.get("_id")),
            "filename": doc.get("filename", "Uploaded file"),
            "collection": doc.get("collection", ""),
            "inserted_rows": doc.get("inserted_rows", 0),
            "processed_rows": doc.get("processed_rows", doc.get("inserted_rows", 0)),
            "type": doc.get("type", ""),
            "uploaded_at": doc.get("uploaded_at"),
            "content_type": doc.get("content_type", ""),
            "selected_sheet": doc.get("selected_sheet", ""),
            "detected_columns": doc.get("detected_columns", []),
            "downloadable": downloadable,
            "data_deletable": bool(doc.get("upload_id")),
        })
    return {"files": jsonable_encoder(cleaned)}


@router.get("/files/{file_id}/download")
async def download_uploaded_file(file_id: str, ctx: Dict[str, Any] = Depends(_require_forecast_context)):
    from bson import ObjectId

    try:
        oid = ObjectId(file_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid file id")

    doc = await forecast_db["uploaded_files"].find_one({"_id": oid, "tenant_id": ctx["tenant_id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="Uploaded file record not found")

    path = doc.get("file_path")
    if not path:
        raise HTTPException(status_code=404, detail="Original file was not stored for this upload")

    resolved = Path(path).resolve()
    if not resolved.exists() or UPLOAD_DIR not in resolved.parents:
        raise HTTPException(status_code=404, detail="Uploaded file not found")

    return FileResponse(
        str(resolved),
        filename=doc.get("filename") or resolved.name,
        media_type=doc.get("content_type") or "application/octet-stream",
    )


@router.delete("/files/{file_id}")
async def delete_uploaded_file(file_id: str, ctx: Dict[str, Any] = Depends(_require_forecast_context)):
    from bson import ObjectId

    try:
        oid = ObjectId(file_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid file id")

    tenant_id = ctx["tenant_id"]
    doc = await forecast_db["uploaded_files"].find_one({"_id": oid, "tenant_id": tenant_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Uploaded file record not found")

    collection = doc.get("collection")
    upload_id = doc.get("upload_id")
    deleted_rows = 0
    if upload_id and collection in {"sales_data", "stock_data"}:
        result = await forecast_db[collection].delete_many({"_upload_id": upload_id, "tenant_id": tenant_id})
        deleted_rows = result.deleted_count

    file_deleted = False
    path = doc.get("file_path")
    if path:
        resolved = Path(path).resolve()
        if UPLOAD_DIR in resolved.parents and resolved.exists():
            try:
                resolved.unlink()
                file_deleted = True
            except OSError:
                file_deleted = False

    await forecast_db["uploaded_files"].delete_one({"_id": oid})
    legacy_data_preserved = not bool(upload_id)
    return {
        "status": "success", "deleted_rows": deleted_rows, "file_deleted": file_deleted,
        "legacy_data_preserved": legacy_data_preserved,
        "message": (
            f"Upload deleted. Removed {deleted_rows} imported rows."
            if not legacy_data_preserved
            else "Upload record deleted. Its older imported rows were preserved because this upload predates per-upload row tracking."
        ),
    }


@router.get("/test", dependencies=[Depends(get_current_superadmin)])
async def test_forecast_db():
    try:
        r = await forecast_db["test_collection"].insert_one({"ping": "ok"})
        return {"status": "success", "message": "✅ Connected!", "id": str(r.inserted_id)}
    except Exception as e:
        return {"status": "error", "detail": str(e)}
