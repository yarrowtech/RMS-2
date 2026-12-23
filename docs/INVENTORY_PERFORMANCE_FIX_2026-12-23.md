# Inventory/Cashier timeout fix — 2026-12-23

## Root cause

MongoDB Atlas cluster is on the **M0 (Free)** tier — shared, throttled
CPU/IOPS. Confirmed via Atlas dashboard (data size only 90MB/512MB, so
the storage cap was never the issue) and direct production timing
tests: a simple indexed read of ~9,000 small documents was taking
60-100+ seconds, and at peak throttling even basic requests (login,
analytics) timed out outright (`NetworkTimeout`, socketTimeoutMS 45s).

This is **not fixed** by the two steps below — it's a temporary
mitigation while still on the free tier. The real fix is upgrading the
Atlas cluster to a dedicated tier (M10+).

## Temporary mitigation — two steps taken

**1. Background cache for `/inventory/current-stock`**
(`rms_backend/app/inventory_cache_job.py`,
`refresh_current_stock_cache` in `app/routes/inventoryroutes.py`)

The live endpoint used to do a full Product Master + GRN + inventory
join on every request (60-100s on the throttled tier). A background
job now recomputes this per tenant every 3 minutes and stores the
result as:
- one document per row in `inventory_current_stock_cache_collection`,
  with a precomputed `sort_key` for server-side pagination (a single
  big per-tenant document was tried first and measured just as slow to
  read back as the live join — one document still has to cross the
  wire in full)
- one small summary document per tenant in
  `inventory_current_stock_meta_collection` (totals, counts, vendor
  list) so a plain page load doesn't need to re-scan every row

A normal page load now reads the meta doc + does a server-side
`skip`/`limit` over the cache collection — measured at **~0.9s**,
down from ~70s. Filtered requests, and a tenant's very first request
before the background job has run once, fall back to reading the full
cached row set and filtering in Python.

The background write itself is chunked (500 docs per `insert_many`)
because a single bulk insert of the full row set was itself observed
to exceed the driver's socket timeout on this tier.

**2. Fixed an N+1 query pattern in `/cashier/product-cache`**
(`app/routes/cashier_routes.py`)

Previously did up to 3 sequential `find_one` calls per
barcode/variant (vendor-only check, store allocation check, quantity
lookup) — for a catalogue with variants, tens of thousands of
round-trips per request. Replaced with two bulk `$in` queries (one for
vendor-only inventory, one for store stock + quantity), independent of
catalogue size.

## Still pending (not done by these two steps)

- Atlas cluster upgrade to M10 (dedicated) — the actual root-cause fix.
- The same background-cache pattern has not yet been applied to other
  heavy endpoints (`/inventory/dashboard`, `/inventory/warehouse-stock`,
  `/inventory/hierarchy-sales-report`, Forecast & Analytics dashboard/
  purchase-plan/design-performance/design-themes) — only
  `/inventory/current-stock` was targeted so far.
- Render backend plan/region not yet confirmed — free-tier idle
  spin-down (15 min) could be a secondary, smaller contributing factor.
