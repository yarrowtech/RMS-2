from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routes import promotions_routes


def test_promotion_preview_reads_staff_authorization_header(monkeypatch):
    seen = []

    async def store_context(authorization):
        seen.append(authorization)
        return {"tenant_id": "raphaaa"} if authorization == "Bearer staff-token" else {}

    class Promotions:
        def find(self, query):
            assert query == {"tenant_id": "raphaaa", "enabled": True}

            async def rows():
                yield {"name": "Ten off", "rule_type": "min_purchase", "tiers": [{"min_amount": 100, "discount_type": "flat", "discount_value": 10}]}

            return rows()

    monkeypatch.setattr(promotions_routes, "get_store_context", store_context)
    monkeypatch.setattr(promotions_routes, "promotions_collection", Promotions())
    app = FastAPI()
    app.include_router(promotions_routes.router)
    client = TestClient(app)
    payload = {"items": [{"barcode": "123", "qty": 1, "price": 100}], "subtotal": 100}
    response = client.post("/api/promotions/evaluate", json=payload, headers={"Authorization": "Bearer staff-token"})
    assert response.status_code == 200
    assert response.json()["total_discount"] == 10
    assert seen == ["Bearer staff-token"]
    assert client.post("/api/promotions/evaluate", json=payload).status_code == 401
