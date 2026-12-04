import json
from datetime import datetime, timezone
from pathlib import Path

from bson import json_util
from pymongo import MongoClient
from app.config import settings

client = MongoClient(settings.mongodb_uri, serverSelectionTimeoutMS=10000)
db = client[settings.mongodb_db]
collection = db.store_stock
query = {"tenant_id": "raphaaa"}
records = list(collection.find(query))
if not records:
    raise RuntimeError("No Raphaaa store stock found; nothing changed")
backup = Path("../.scratch") / f"raphaaa-store-stock-backup-{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}.json"
with backup.open("x", encoding="utf-8") as output:
    output.write(json_util.dumps(records))
    output.flush()
print(f"Backed up {len(records)} records to {backup}")
result = collection.update_many(query, {"$set": {
    "stockQty": 0, "freshQty": 0, "agedQty": 0, "stockValue": 0,
    "agedAvgMonths": 0, "stockImportRows": [], "updatedAt": datetime.now(timezone.utc),
}})
remaining = collection.count_documents({**query, "stockQty": {"$ne": 0}})
print(f"Matched {result.matched_count}; modified {result.modified_count}; nonzero remaining {remaining}")
