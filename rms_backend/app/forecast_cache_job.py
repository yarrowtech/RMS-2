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
from .raphaaa_product_enrichment import is_raphaaa_tenant
from .routes.forecast_analytics_routes import (
    refresh_forecast_dashboard_cache,
    _compute_design_performance, _compute_design_themes, _compute_raphaaa_purchase_plan,
    _set_param_cache, RaphaaaPurchasePlanRequest,
    DESIGN_PERFORMANCE_DEFAULT_PARAMS, DESIGN_THEMES_DEFAULT_PARAMS, PURCHASE_PLAN_RAPHAAA_DEFAULT_PARAMS,
)

logger = logging.getLogger(__name__)

REFRESH_INTERVAL_SECONDS = 180  # 3 minutes


async def _refresh_raphaaa_param_caches(tenant_id: str) -> None:
    """Keeps warm only the DEFAULT parameter combination for each of the
    three Raphaaa-only, parameter-sensitive endpoints -- whatever a tab
    shows on first open. Any other parameter combination a user picks
    interactively is cached lazily on its own first request instead (see
    each endpoint's cache-miss fallback in forecast_analytics_routes.py)."""
    dp_params = DESIGN_PERFORMANCE_DEFAULT_PARAMS
    payload = await _compute_design_performance(
        tenant_id, dp_params["history_years"], dp_params["good_top_pct"], dp_params["max_decline_pct"],
        dp_params["date_from"], dp_params["date_to"],
    )
    await _set_param_cache(tenant_id, "design-performance", dp_params, payload)

    dt_params = DESIGN_THEMES_DEFAULT_PARAMS
    payload = await _compute_design_themes(
        tenant_id, dt_params["history_years"], dt_params["good_top_pct"], dt_params["max_decline_pct"],
    )
    await _set_param_cache(tenant_id, "design-themes", dt_params, payload)

    pp_params = PURCHASE_PLAN_RAPHAAA_DEFAULT_PARAMS
    payload = await _compute_raphaaa_purchase_plan(tenant_id, RaphaaaPurchasePlanRequest(**pp_params))
    await _set_param_cache(tenant_id, "purchase-plan-raphaaa", pp_params, payload)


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

                if is_raphaaa_tenant(tenant_id):
                    try:
                        await _refresh_raphaaa_param_caches(tenant_id)
                        logger.info("Raphaaa design-performance/themes/purchase-plan caches refreshed: %s", tenant_id)
                    except Exception:
                        logger.exception("Raphaaa param cache refresh failed for tenant %s", tenant_id)
        except Exception:
            logger.exception("Forecast dashboard cache refresh loop failed")
        await asyncio.sleep(REFRESH_INTERVAL_SECONDS)
