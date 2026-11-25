from fastapi import Depends, FastAPI, HTTPException, Request
import asyncpg, aio_pika, json, os, asyncio
from contextlib import asynccontextmanager
import jwt
from jwt import InvalidTokenError

DATABASE_URL = os.getenv("DATABASE_URL")
RABBITMQ_URL = os.getenv("RABBITMQ_URL")
JWT_SECRET = os.getenv("JWT_SECRET")
if not JWT_SECRET:
    raise RuntimeError("JWT_SECRET wajib dikonfigurasi.")

def authenticate(request: Request):
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="Autentikasi diperlukan.")
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except InvalidTokenError:
        raise HTTPException(status_code=401, detail="Sesi tidak valid atau telah berakhir.")

async def process_message(message: aio_pika.IncomingMessage):
    async with message.process():
        pass 

async def start_rabbitmq_consumer():
    while True:
        try:
            conn = await aio_pika.connect_robust(RABBITMQ_URL)
            ch = await conn.channel()
            ex = await ch.declare_exchange('sales_exchange', aio_pika.ExchangeType.TOPIC, durable=True)
            q = await ch.declare_queue('sale_created_queue', durable=True)
            await q.bind(ex, routing_key='sale.created')
            await q.consume(process_message)
            break
        except Exception:
            await asyncio.sleep(5)

@asynccontextmanager
async def lifespan(app: FastAPI):
    task = asyncio.create_task(start_rabbitmq_consumer())
    yield
    task.cancel()

app = FastAPI(lifespan=lifespan)

@app.get("/reports")
async def get_reports(user: dict = Depends(authenticate)):
    conn = await asyncpg.connect(DATABASE_URL)
    try:
        # Gunakan AT TIME ZONE untuk memaksa waktu ke WIB (Asia/Jakarta)
        rows = await conn.fetch("""
            SELECT 
                s.id, 
                TO_CHAR(s.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jakarta', 'DD Mon YYYY, HH24:MI') AS waktu,
                k.name AS kios_name, 
                f.name AS fertilizer_name, 
                CAST(s.quantity AS FLOAT) AS jumlah,
                CAST(s.total_price AS FLOAT) AS harga
            FROM sales s
            JOIN kiosks k ON s.kios_id = k.id
            JOIN fertilizer_types f ON s.fertilizer_type_id = f.id
            ORDER BY s.created_at DESC
        """)
        
        result = []
        for r in rows:
            result.append({
                "id": r['id'],
                "created_at": r['waktu'], 
                "kios_name": r['kios_name'],
                "fertilizer_name": r['fertilizer_name'],
                "quantity": r['jumlah'],  
                "total_price": r['harga'] 
            })
        return result
    except Exception as e:
        print(f"ERROR: {e}")
        raise HTTPException(status_code=500, detail="Gagal memuat laporan transaksi.")
    finally:
        await conn.close()
