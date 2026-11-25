from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import asyncpg
import os

app = FastAPI(title="Allocation Service")
DATABASE_URL = os.getenv("DATABASE_URL")

class ValidateRequest(BaseModel):
    kios_id: int = Field(gt=0)
    fertilizer_type_id: int = Field(gt=0)
    quantity: float = Field(gt=0)

@app.get("/health")
def health():
    return {"status": "UP", "service": "allocation-service"}

@app.get("/allocations")
async def get_allocations():
    conn = await asyncpg.connect(DATABASE_URL)
    try:
        rows = await conn.fetch("""
            SELECT id, kios_id, fertilizer_type_id, quota, used_quota, period_start, period_end 
            FROM allocations
        """)
        # Konversi Decimal ke float agar bisa dibaca JSON
        result = []
        for row in rows:
            d = dict(row)
            d['quota'] = float(d['quota'])
            d['used_quota'] = float(d['used_quota'])
            d['period_start'] = str(d['period_start'])
            d['period_end'] = str(d['period_end'])
            result.append(d)
        return result
    finally:
        await conn.close()

@app.post("/rpc/validate")
async def validate_quota(req: ValidateRequest):
    conn = await asyncpg.connect(DATABASE_URL)
    try:
        async with conn.transaction():
            row = await conn.fetchrow("""
                SELECT id, quota, used_quota FROM allocations
                WHERE kios_id = $1 AND fertilizer_type_id = $2
                  AND period_start <= CURRENT_DATE AND period_end >= CURRENT_DATE
                FOR UPDATE
            """, req.kios_id, req.fertilizer_type_id)

            if not row:
                raise HTTPException(status_code=404, detail="Alokasi tidak ditemukan untuk kios ini")

            quota = float(row['quota'])
            used_quota = float(row['used_quota'])
            remaining = quota - used_quota
            if req.quantity > remaining:
                return {
                    "valid": False,
                    "message": "Kuota tidak mencukupi",
                    "remaining": remaining
                }

            await conn.execute("""
                UPDATE allocations SET used_quota = used_quota + $1 WHERE id = $2
            """, req.quantity, row['id'])

            return {
                "valid": True,
                "message": "Kuota tersedia",
                "remaining": remaining - req.quantity
            }
    except HTTPException:
        raise
    except Exception as e:
        print(f"Error: {str(e)}")
        raise HTTPException(status_code=500, detail="Gagal memvalidasi alokasi.")
    finally:
        await conn.close()
