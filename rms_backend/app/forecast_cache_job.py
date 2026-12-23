"""Background refresh for Forecast & Analytics's /dashboard cache.

Same "recomputed wholesale on a schedule" pattern as
inventory_cache_job.py -- the heavy demand-forecast + sales-KPI + stock-map
computation runs here, in the background, instead of on every live page
load. A live request just reads the small cached document (see
forecast_dashboard_cache_collection in db.py and
refresh_forecast_dashboard_cache in routes/forecast_analytics_routes.py).
"""
import asyncio
import logging

from .db import admins_collection
from .routes.forecast_analytics_routes import refresh_forecast_dashboard_cache

logger = logging.getLogger(__name__)

REFRESH_INTERVAL_SECONDS = 180  # 3 minutes


async def run_forecast_cache_refresh_loop() -> None:
    while True:
        try:
            # Same eligibility gate /auto-run and _require_forecast_context
            # use per-request: only tenants with Forecast & Analytics
            # actually enabled for an admin.
            tenant_ids = await admins_collection.distinct("tenant_id", {
                "tenant_id": {"$ne": None},
                "$or": [
                    {"managedDepartments": "Forecast & Analytics"},
                    {"permissions": "forecast_analytics"},
                ],
            })
            for tenant_id in tenant_ids:
                if not tenant_id:
                    continue
                try:
                    await refresh_forecast_dashboard_cache(tenant_id)
                    logger.info("Forecast dashboard cache refreshed: %s", tenant_id)
                except Exception:
                    logger.exception("Forecast dashboard cache refresh failed for tenant %s", tenant_id)
        except Exception:
            logger.exception("Forecast dashboard cache refresh loop failed")
        await asyncio.sleep(REFRESH_INTERVAL_SECONDS)
