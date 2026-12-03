import json
import os
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from functools import wraps

import jwt
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from flask import Flask, g, jsonify, request

app = Flask(__name__)
instance_id = socket.gethostname()
port = int(os.getenv("PORT", "3002"))


def database_connection():
    return psycopg.connect(
        host=os.getenv("POSTGRES_HOST"),
        port=int(os.getenv("POSTGRES_PORT", "5432")),
        user=os.getenv("POSTGRES_USER"),
        password=os.getenv("POSTGRES_PASSWORD"),
        dbname=os.getenv("POSTGRES_DB"),
        row_factory=dict_row,
    )


def require_auth(*roles):
    def decorator(handler):
        @wraps(handler)
        def wrapped(*args, **kwargs):
            internal_token = os.getenv("INTERNAL_SERVICE_TOKEN")
            if internal_token and request.headers.get("X-Internal-Service-Token") == internal_token:
                g.role = "service"
            else:
                authorization = request.headers.get("Authorization", "")
                token = authorization[7:] if authorization.startswith("Bearer ") else ""
                if not token:
                    return jsonify(error="Token autentikasi diperlukan"), 401
                try:
                    claims = jwt.decode(
                        token,
                        os.getenv("JWT_SECRET"),
                        algorithms=["HS256"],
                        issuer="agripay-auth",
                    )
                except jwt.PyJWTError:
                    return jsonify(error="Token tidak valid atau sudah kedaluwarsa"), 401
                g.role = claims.get("role")
            if g.role != "service" and (not roles or g.role not in roles):
                return jsonify(error="Anda tidak memiliki hak untuk melakukan tindakan ini"), 403
            return handler(*args, **kwargs)

        return wrapped

    return decorator


def discover_service(name):
    url = f"{os.getenv('CONSUL_URL')}/v1/health/service/{name}?passing=true"
    with urllib.request.urlopen(url, timeout=3) as response:
        services = json.loads(response.read())
    if not services:
        raise RuntimeError(f"No healthy instance registered for {name}")
    service = services[0]["Service"]
    address = service.get("Address") or service["Service"]
    return f"http://{address}:{service['Port']}"


def call_internal(url, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Content-Type": "application/json",
            "X-Internal-Service-Token": os.getenv("INTERNAL_SERVICE_TOKEN", ""),
        },
    )
    with urllib.request.urlopen(req, timeout=5) as response:
        return json.loads(response.read())


def validate_master(entity, code):
    base = discover_service("master-data-service")
    return call_internal(
        f"{base}/internal/validate/{entity}/{urllib.parse.quote(str(code), safe='')}"
    )


def outbox(cursor, event_id, event_type, payload):
    cursor.execute(
        "INSERT INTO app_domain_outbox(event_id,event_type,payload) VALUES(%s,%s,%s)",
        (event_id, event_type, Jsonb(payload)),
    )


@app.get("/health")
def health():
    return jsonify(status="ok", service="allocation", instanceId=instance_id)


@app.get("/benchmark/load")
@require_auth("super_admin")
def benchmark_load():
    try:
        duration_ms = int(request.args.get("durationMs", ""))
    except ValueError:
        return jsonify(error="durationMs harus berupa bilangan bulat antara 20 dan 250"), 400
    if duration_ms < 20 or duration_ms > 250:
        return jsonify(error="durationMs harus berupa bilangan bulat antara 20 dan 250"), 400
    time.sleep(duration_ms / 1000)
    return jsonify(service="allocation", instanceId=instance_id, durationMs=duration_ms)


@app.get("/allocations")
@require_auth("super_admin", "admin", "warehouse")
def list_allocations():
    with database_connection() as connection:
        rows = connection.execute(
            "SELECT * FROM app_allocations ORDER BY id DESC"
        ).fetchall()
        return jsonify([dict(row) for row in rows])


@app.post("/allocations")
@require_auth("super_admin", "admin", "warehouse")
def create_allocation():
    payload = request.get_json(silent=True) or {}
    kiosk = payload.get("kioskCode")
    fertilizer = payload.get("fertilizer")
    quantity = positive_integer(payload.get("quantity"))
    sales_quota = positive_integer(payload.get("salesQuota"))
    if not kiosk or not fertilizer or not quantity or not sales_quota:
        return jsonify(error="Kios, jenis pupuk, dan kuota penerimaan serta penjualan positif wajib diisi"), 400
    try:
        validate_master("kiosks", kiosk)
        validate_master("fertilizers", fertilizer_code(fertilizer))
        stock = call_internal(
            f"{discover_service('inventory-service')}/internal/available/{urllib.parse.quote(fertilizer, safe='')}"
        )
        if stock["quantity"] < quantity:
            return jsonify(error="Stok gudang tidak cukup untuk membuat alokasi"), 409
        valid_from = payload.get("validFrom")
        valid_to = payload.get("validTo")
        allocation_code = f"ALLOC-{uuid.uuid4()}"
        with database_connection() as connection:
            row = connection.execute(
                """
                INSERT INTO app_allocations
                    (allocation_code,kiosk_code,fertilizer,quantity,sales_quota,valid_from,valid_to)
                VALUES (%s,%s,%s,%s,%s,COALESCE(%s::date,CURRENT_DATE),
                    COALESCE(%s::date,CURRENT_DATE + 30))
                RETURNING *
                """,
                (allocation_code, kiosk, fertilizer, quantity, sales_quota, valid_from, valid_to),
            ).fetchone()
            outbox(
                connection,
                allocation_code,
                "allocation.created",
                {
                    "allocationCode": allocation_code,
                    "kioskCode": kiosk,
                    "fertilizer": fertilizer,
                    "quantity": quantity,
                    "salesQuota": sales_quota,
                },
            )
        return jsonify(dict(row)), 201
    except urllib.error.HTTPError as error:
        details = error.read().decode(errors="replace")
        return jsonify(error=details or "Validasi data terkait gagal"), 422
    except (urllib.error.URLError, RuntimeError) as error:
        app.logger.error("Allocation dependency unavailable: %s", error)
        return jsonify(error="Layanan validasi belum tersedia"), 503
    except (TypeError, ValueError, psycopg.Error) as error:
        app.logger.error("Allocation creation failed: %s", error)
        return jsonify(error="Alokasi tidak dapat disimpan"), 400


@app.post("/internal/consume-transfer")
@require_auth()
def consume_transfer():
    payload = request.get_json(silent=True) or {}
    operation_id = payload.get("operationId")
    kiosk = payload.get("kioskCode")
    fertilizer = payload.get("fertilizer")
    quantity = positive_integer(payload.get("quantity"))
    if not operation_id or not kiosk or not fertilizer or not quantity:
        return jsonify(error="Data penerimaan alokasi tidak lengkap"), 400
    try:
        with database_connection() as connection:
            connection.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (operation_id,))
            previous = connection.execute(
                "SELECT operation_type,status,allocation_id,quantity FROM app_allocation_operations WHERE operation_id=%s FOR UPDATE",
                (operation_id,),
            ).fetchone()
            if previous:
                if previous["operation_type"] != "transfer" or previous["status"] != "consumed":
                    return jsonify(error="Operasi penerimaan telah dikompensasi atau tidak cocok"), 409
                return jsonify(receivedBy=instance_id, kioskCode=kiosk, fertilizer=fertilizer, quantity=previous["quantity"], status="received")
            allocation = connection.execute(
                """
                SELECT * FROM app_allocations
                WHERE kiosk_code=%s AND fertilizer=%s AND status='active'
                  AND CURRENT_DATE BETWEEN valid_from AND valid_to
                  AND quantity-received_quantity >= %s
                ORDER BY id DESC LIMIT 1 FOR UPDATE
                """,
                (kiosk, fertilizer, quantity),
            ).fetchone()
            if not allocation:
                return jsonify(error="Kios tidak memiliki hak penerimaan atau sisa kuota tidak mencukupi"), 409
            connection.execute(
                "UPDATE app_allocations SET received_quantity=received_quantity+%s WHERE id=%s",
                (quantity, allocation["id"]),
            )
            connection.execute(
                """
                INSERT INTO app_allocation_operations(operation_id,allocation_id,quantity,status,operation_type)
                VALUES(%s,%s,%s,'consumed','transfer')
                """,
                (operation_id, allocation["id"], quantity),
            )
            outbox(
                connection,
                f"allocation-received-{operation_id}",
                "allocation.received",
                {"operationId": operation_id, "kioskCode": kiosk, "fertilizer": fertilizer, "quantity": quantity},
            )
        return jsonify(receivedBy=instance_id, kioskCode=kiosk, fertilizer=fertilizer, quantity=quantity, status="received"), 201
    except psycopg.Error as error:
        app.logger.error("Allocation receipt validation failed: %s", error)
        return jsonify(error="Hak penerimaan tidak dapat divalidasi"), 500


@app.post("/internal/consume")
@require_auth()
def consume():
    payload = request.get_json(silent=True) or {}
    operation_id = payload.get("operationId")
    kiosk = payload.get("kioskId")
    fertilizer = payload.get("item")
    quantity = positive_integer(payload.get("quantity"))
    if not operation_id or not kiosk or not fertilizer or not quantity:
        return jsonify(error="Data konsumsi alokasi tidak lengkap"), 400
    try:
        with database_connection() as connection:
            connection.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (operation_id,))
            previous = connection.execute(
                "SELECT operation_type,status,allocation_id,quantity FROM app_allocation_operations WHERE operation_id=%s FOR UPDATE",
                (operation_id,),
            ).fetchone()
            if previous:
                if previous["operation_type"] != "sale" or previous["status"] != "consumed":
                    return jsonify(error="Konsumsi alokasi telah dikompensasi"), 409
                return jsonify(allocatedBy=instance_id, kioskId=kiosk, item=fertilizer, quantity=previous["quantity"], status="allocated")
            allocation = connection.execute(
                """
                SELECT * FROM app_allocations
                WHERE kiosk_code=%s AND fertilizer=%s AND status='active'
                  AND CURRENT_DATE BETWEEN valid_from AND valid_to
                  AND sales_quota-used_quantity >= %s
                ORDER BY id DESC LIMIT 1 FOR UPDATE
                """,
                (kiosk, fertilizer, quantity),
            ).fetchone()
            if not allocation:
                previous = connection.execute(
                    "SELECT operation_type,status,allocation_id,quantity FROM app_allocation_operations WHERE operation_id=%s FOR UPDATE",
                    (operation_id,),
                ).fetchone()
                if previous and previous["operation_type"] == "sale" and previous["status"] == "consumed":
                    return jsonify(allocatedBy=instance_id, kioskId=kiosk, item=fertilizer, quantity=previous["quantity"], status="allocated")
                return jsonify(error="Kios tidak memiliki alokasi aktif atau kuota tidak mencukupi"), 409
            # Recheck after the allocation row lock to serialize concurrent requests using the same key.
            previous = connection.execute(
                "SELECT operation_type,status,allocation_id,quantity FROM app_allocation_operations WHERE operation_id=%s FOR UPDATE",
                (operation_id,),
            ).fetchone()
            if previous:
                if previous["operation_type"] != "sale" or previous["status"] != "consumed":
                    return jsonify(error="Konsumsi alokasi telah dikompensasi"), 409
                return jsonify(allocatedBy=instance_id, kioskId=kiosk, item=fertilizer, quantity=previous["quantity"], status="allocated")
            connection.execute(
                "UPDATE app_allocations SET used_quantity=used_quantity+%s WHERE id=%s",
                (quantity, allocation["id"]),
            )
            connection.execute(
                """
                INSERT INTO app_allocation_operations(operation_id,allocation_id,quantity,status)
                VALUES(%s,%s,%s,'consumed')
                """,
                (operation_id, allocation["id"], quantity),
            )
            connection.execute(
                "INSERT INTO allocation_records(kiosk_id,item,quantity,allocation_instance) VALUES(%s,%s,%s,%s)",
                (kiosk, fertilizer, quantity, instance_id),
            )
            outbox(
                connection,
                f"allocation-consumed-{operation_id}",
                "allocation.consumed",
                {"operationId": operation_id, "kioskCode": kiosk, "fertilizer": fertilizer, "quantity": quantity},
            )
        return jsonify(allocatedBy=instance_id, kioskId=kiosk, item=fertilizer, quantity=quantity, status="allocated"), 201
    except psycopg.Error as error:
        app.logger.error("Allocation consumption failed: %s", error)
        return jsonify(error="Kuota alokasi tidak dapat dikurangi"), 500


@app.post("/internal/compensate/<operation_id>")
@require_auth()
def compensate(operation_id):
    try:
        with database_connection() as connection:
            connection.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (operation_id,))
            operation = connection.execute(
                "SELECT * FROM app_allocation_operations WHERE operation_id=%s FOR UPDATE",
                (operation_id,),
            ).fetchone()
            if not operation:
                payload = request.get_json(silent=True) or {}
                quantity = positive_integer(payload.get("quantity"))
                operation_type = payload.get("operationType", "sale")
                if operation_type not in ("sale", "transfer"):
                    return jsonify(error="Jenis kompensasi tidak valid"), 400
                if quantity and payload.get("kioskId") and payload.get("item"):
                    connection.execute(
                        """
                        INSERT INTO app_allocation_operations(operation_id,allocation_id,quantity,status,operation_type)
                        VALUES(%s,NULL,%s,'restored',%s)
                        """,
                        (operation_id, quantity, operation_type),
                    )
                    return jsonify(status="restored")
                return jsonify(status="not_consumed")
            if operation["status"] == "consumed":
                counter = "received_quantity" if operation["operation_type"] == "transfer" else "used_quantity"
                connection.execute(
                    f"UPDATE app_allocations SET {counter}=GREATEST(0,{counter}-%s) WHERE id=%s",
                    (operation["quantity"], operation["allocation_id"]),
                )
                connection.execute(
                    "UPDATE app_allocation_operations SET status='restored' WHERE operation_id=%s",
                    (operation_id,),
                )
                outbox(
                    connection,
                    f"allocation-restored-{operation_id}",
                    "allocation.restored",
                    {"operationId": operation_id, "operationType": operation["operation_type"]},
                )
        return jsonify(status="restored")
    except psycopg.Error as error:
        app.logger.error("Allocation compensation failed: %s", error)
        return jsonify(error="Kompensasi alokasi gagal"), 500


def positive_integer(value):
    try:
        parsed = int(value)
        return parsed if parsed > 0 and str(value).strip() == str(parsed) else None
    except (TypeError, ValueError):
        return None


def fertilizer_code(fertilizer):
    return {"Pupuk Urea": "UREA", "Pupuk NPK": "NPK", "Pupuk Organik": "ORGANIK"}.get(fertilizer, fertilizer)


def register_service():
    service_id = os.getenv("HOSTNAME", f"allocation-{os.getpid()}")
    address = service_id or os.getenv("SERVICE_ADDRESS", "allocation-service")
    service = {
        "ID": service_id,
        "Name": "allocation-service",
        "Address": address,
        "Port": port,
        "Check": {
            "HTTP": f"http://{address}:{port}/health",
            "Interval": "10s",
            "Timeout": "3s",
            "DeregisterCriticalServiceAfter": "1m",
        },
    }
    request_data = urllib.request.Request(
        f"{os.getenv('CONSUL_URL')}/v1/agent/service/register",
        data=json.dumps(service).encode(),
        headers={"Content-Type": "application/json"},
        method="PUT",
    )
    with urllib.request.urlopen(request_data, timeout=5) as response:
        if response.status >= 300:
            raise RuntimeError(f"Consul registration failed: {response.status}")
    return service_id


if __name__ == "__main__":
    registered_id = register_service()

    def deregister():
        req = urllib.request.Request(
            f"{os.getenv('CONSUL_URL')}/v1/agent/service/deregister/{registered_id}",
            method="PUT",
        )
        try:
            urllib.request.urlopen(req, timeout=3).close()
        except urllib.error.URLError:
            app.logger.exception("Consul deregistration failed")

    import atexit

    atexit.register(deregister)
    app.run(host="0.0.0.0", port=port)
