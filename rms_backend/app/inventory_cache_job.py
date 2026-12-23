"""Background refresh for /inventory/current-stock's per-tenant cache.

Same "recomputed wholesale on a schedule" pattern as the Forecast &
Analytics cron job (forecast_low_stock_alerts_collection) -- the heavy
Product Master + GRN + inventory join runs here, in the background, instead
of on every live page load. A live request just reads the small cached
document (see inventory_current_stock_cache_collection in db.py and
refresh_current_stock_cache in routes/inventoryroutes.py).
"""
import asyncio
import logging

from .db import tenants_collection
from .routes.inventoryroutes import refresh_current_stock_cache

logger = logging.getLogger(__name__)

REFRESH_INTERVAL_SECONDS = 180  # 3 minutes


async def run_inventory_cache_refresh_loop() -> None:
    while True:
        try:
            tenant_ids = [
                t["tenant_id"]
                async for t in tenants_collection.find({}, {"tenant_id": 1, "_id": 0})
                if t.get("tenant_id")
            ]
            for tenant_id in tenant_ids:
                try:
                    count = await refresh_current_stock_cache(tenant_id)
                    logger.info("Inventory current-stock cache refreshed: %s (%s rows)", tenant_id, count)
                except Exception:
                    logger.exception("Inventory current-stock cache refresh failed for tenant %s", tenant_id)
        except Exception:
            logger.exception("Inventory current-stock cache refresh loop failed")
        await asyncio.sleep(REFRESH_INTERVAL_SECONDS)
