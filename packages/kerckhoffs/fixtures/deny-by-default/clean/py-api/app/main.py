# Kerckhoffs fixture. Local only, never deployed.
from fastapi import FastAPI

app = FastAPI()

@app.delete("/api/orders/{order_id}")
def delete_order(order_id: str):
    return {"deleted": order_id}
