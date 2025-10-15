import os
import sqlite3
import smtplib
import base64
from email.message import EmailMessage
from flask import Flask, request, jsonify, send_from_directory, abort
from flask_cors import CORS
import json
import urllib.request
import urllib.parse

DB_PATH = os.environ.get("DB_PATH", os.path.join(os.path.dirname(__file__), "roadcare.db"))
FRONTEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir, "frontend"))

def get_db_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS issues (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT,
            email TEXT,
            phone TEXT,
            location_text TEXT,
            lat REAL,
            lng REAL,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            photo_url TEXT,
            status TEXT NOT NULL DEFAULT 'submitted',
            progress INTEGER NOT NULL DEFAULT 0,
            deleted INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        """
    )
    # Safe migrations for older DBs
    cur.execute("PRAGMA table_info(issues);")
    cols = [row[1] for row in cur.fetchall()]
    if 'progress' not in cols:
        try:
            cur.execute("ALTER TABLE issues ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;")
        except sqlite3.OperationalError:
            pass
    cur.execute("PRAGMA table_info(issues);")
    cols = [row[1] for row in cur.fetchall()]
    if 'deleted' not in cols:
        try:
            cur.execute("ALTER TABLE issues ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;")
        except sqlite3.OperationalError:
            pass
    conn.commit()
    conn.close()

app = Flask(__name__)
# Be lenient with trailing slashes to avoid 404/405 on '/api/.../'
app.url_map.strict_slashes = False
CORS(app)  # Demo: allow all origins; restrict for production

# Initialize database once at startup (Flask 3 removed before_first_request hook)
init_db()

# --- Return JSON for common API errors instead of HTML ---
@app.errorhandler(405)
def handle_method_not_allowed(e):
    if request.path.startswith('/api/'):
        resp = jsonify({"error": "method_not_allowed", "message": str(e)})
        resp.headers["Cache-Control"] = "no-store"
        return resp, 405
    return e, 405

@app.errorhandler(404)
def handle_not_found(e):
    if request.path.startswith('/api/'):
        resp = jsonify({"error": "not_found", "message": "No such API route"})
        resp.headers["Cache-Control"] = "no-store"
        return resp, 404
    return e, 404

@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"})

# ----- Reverse geocoding via backend for consistent accuracy -----
def _compose_address_from_nominatim(data: dict) -> str | None:
    if not isinstance(data, dict):
        return None
    addr = data.get("address") or {}
    parts = []
    if addr.get("house_number") and addr.get("road"):
        parts.append(f"{addr.get('house_number')} {addr.get('road')}")
    elif addr.get("road"):
        parts.append(addr.get("road"))
    for k in ["neighbourhood","suburb","village","town","city_district","city","state_district","state","postcode","country"]:
        v = addr.get(k)
        if v:
            parts.append(v)
    composed = ", ".join([p for p in parts if p])
    return composed or data.get("display_name")

@app.route("/api/reverse_geocode", methods=["GET"])
def reverse_geocode_api():
    lat = request.args.get("lat")
    lng = request.args.get("lng")
    try:
        lat_f = float(lat)
        lng_f = float(lng)
    except Exception:
        return jsonify({"error":"invalid_lat_lng"}), 400

    # Try Mappls if configured
    mappls_key = os.environ.get("MAPPLS_MAPS_KEY") or os.environ.get("MAPPLS_API_KEY")
    if mappls_key:
        try:
            url = f"https://atlas.mappls.com/api/places/geocode?latlng={urllib.parse.quote(str(lat_f))},{urllib.parse.quote(str(lng_f))}"
            req = urllib.request.Request(url, headers={"Accept":"application/json","Authorization": mappls_key})
            with urllib.request.urlopen(req, timeout=6) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="ignore"))
                addr = data.get("formattedAddress") or data.get("address")
                if not addr:
                    sugg = data.get("suggestedLocations")
                    if isinstance(sugg, list) and sugg:
                        addr = sugg[0].get("placeAddress")
                if addr:
                    out = jsonify({"address": addr})
                    out.headers["Cache-Control"] = "no-store"
                    return out
        except Exception:
            pass

    # Fallback: OpenStreetMap Nominatim
    try:
        q = urllib.parse.urlencode({"format":"json","lat":str(lat_f),"lon":str(lng_f),"zoom":"18","addressdetails":"1"})
        url = f"https://nominatim.openstreetmap.org/reverse?{q}"
        req = urllib.request.Request(url, headers={"Accept":"application/json","Accept-Language":"en-IN,en;q=0.9","User-Agent":"roadcare-demo/1.0"})
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            addr = _compose_address_from_nominatim(data)
            if addr:
                out = jsonify({"address": addr})
                out.headers["Cache-Control"] = "no-store"
                return out
    except Exception:
        pass

    return jsonify({"address": None}), 200

@app.route("/api/issues", methods=["GET"])
def list_issues():
    conn = get_db_connection()
    issues = conn.execute(
        "SELECT id, name, email, phone, location_text, lat, lng, category, description, photo_url, status, progress, created_at FROM issues WHERE deleted = 0 ORDER BY created_at DESC LIMIT 100"
    ).fetchall()
    conn.close()
    def to_workflow(s: str, progress: int | None = None) -> str:
        # New mapping primarily based on progress thresholds
        if isinstance(progress, int):
            if progress >= 100:
                return "finished"
            if progress >= 75:
                return "almost_done"
            if progress >= 50:
                return "in_progress"
            if progress >= 25:
                return "task_assigned"
            return "submitted"
        # Fallback to legacy/server status if progress missing
        if not s:
            return "submitted"
        s = s.lower()
        if s in {"submitted","task_assigned","in_progress","almost_done","finished"}:
            return s
        if s in {"in_review","work_in_progress"}:
            return "in_progress"
        if s in {"open"}:
            return "submitted"
        if s in {"resolved"}:
            return "finished"
        return "submitted"

    items = []
    for row in issues:
        d = dict(row)
        d["workflow_status"] = to_workflow(d.get("status"), d.get("progress"))
        items.append(d)
    resp = jsonify({"issues": items})
    # Avoid stale caches in admin/frontend after deletes/updates
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    resp.headers["Expires"] = "0"
    return resp

@app.route("/api/issues", methods=["POST"])
def create_issue():
    data = request.get_json(silent=True) or {}

    # Minimal validation for beginner demo
    category = (data.get("category") or "").strip()
    description = (data.get("description") or "").strip()
    if not category or not description:
        return jsonify({"error": "category and description are required"}), 400

    name = (data.get("name") or "").strip() or None
    email = (data.get("email") or "").strip() or None
    phone = (data.get("phone") or "").strip() or None
    location_text = (data.get("location_text") or "").strip() or None
    lat = data.get("lat")
    lng = data.get("lng")
    photo_url = (data.get("photo_url") or "").strip() or None

    # Clamp progress to 0..100 if provided
    progress = data.get("progress")
    if isinstance(progress, (int, float)):
        progress = max(0, min(100, int(progress)))
    else:
        progress = 0

    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO issues (name, email, phone, location_text, lat, lng, category, description, photo_url, progress)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (name, email, phone, location_text, lat, lng, category, description, photo_url, progress),
    )
    conn.commit()
    new_id = cur.lastrowid
    conn.close()

    # Send notification email (best-effort)
    try:
        send_issue_email(new_id, name, email, phone, category, description, location_text, lat, lng, photo_url)
    except Exception:
        # Do not fail request on email errors
        pass

    return jsonify({"id": new_id}), 201

def send_issue_email(issue_id, name, email_addr, phone, category, description, location_text, lat, lng, photo_url=None):
    smtp_host = os.environ.get("SMTP_HOST")
    smtp_port = int(os.environ.get("SMTP_PORT", "587"))
    smtp_user = os.environ.get("SMTP_USER")
    smtp_pass = os.environ.get("SMTP_PASS")
    email_to = os.environ.get("EMAIL_TO", "roadcareteambwu@gmail.com")
    email_from = os.environ.get("EMAIL_FROM", smtp_user or "roadcare@localhost")
    if not (smtp_host and email_to):
        return

    # Subject/body per requirement
    subject = f"Immediately take action on {category}"  # email subject
    lines = [
        f"Description: {description}",  # mail body begins with Description
        "",
        f"Issue ID: #{issue_id}",
        f"Category: {category}",
        f"Location text: {location_text or '-'}",
        f"Latitude/Longitude: {lat}, {lng}",
        f"Reporter: {name or '-'} | Email: {email_addr or '-'} | Phone: {phone or '-'}",
    ]
    
    # Add photo info to email body if available
    if photo_url:
        lines.append("")
        lines.append("Photo attached: Yes")
    else:
        lines.append("")
        lines.append("Photo attached: No")
    
    body = "\n".join(lines)

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = email_from
    # Support comma-separated recipients
    msg["To"] = ", ".join([addr.strip() for addr in str(email_to).split(',') if addr.strip()])
    if email_addr:
        msg["Reply-To"] = email_addr
    msg.set_content(body)

    # Attach photo if provided (assuming base64 data URL format)
    if photo_url and photo_url.startswith("data:image/"):
        try:
            # Parse data URL: data:image/jpeg;base64,/9j/4AAQSkZJRgABA...
            header, data = photo_url.split(",", 1)
            # Extract content type from header
            content_type = header.split(";")[0].split(":")[1]  # image/jpeg
            # Decode base64 data
            image_data = base64.b64decode(data)
            
            # Add attachment
            msg.add_attachment(
                image_data,
                maintype="image",
                subtype=content_type.split("/")[1],  # jpeg, png, etc.
                filename=f"roadcare_issue_{issue_id}.{content_type.split('/')[-1]}"
            )
        except Exception as e:
            # If photo attachment fails, continue without it
            print(f"Warning: Could not attach photo to email: {e}")

    with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
        server.starttls()
        if smtp_user and smtp_pass:
            server.login(smtp_user, smtp_pass)
        server.send_message(msg)

# ----- Admin: update issue status/progress (token-protected) -----
def require_admin():
    admin_token = os.environ.get("ADMIN_TOKEN")
    provided = request.headers.get("X-Admin-Token") or request.args.get("admin_token")
    if not admin_token:
        abort(403)
    if provided != admin_token:
        abort(401)

@app.route("/api/issues/<int:issue_id>", methods=["PUT", "PATCH"])
def update_issue(issue_id: int):
    require_admin()
    data = request.get_json(silent=True) or {}
    status = data.get("status")
    progress = data.get("progress")
    fields = []
    values = []
    # Normalize and clamp progress if provided
    prog = None
    if isinstance(progress, (int, float)):
        prog = max(0, min(100, int(progress)))
        fields.append("progress = ?")
        values.append(prog)
    # Derive status from progress if progress provided; this overrides manual status
    allowed = {"submitted","task_assigned","in_progress","almost_done","finished"}
    if prog is not None:
        if prog >= 100:
            derived = "finished"
        elif prog >= 75:
            derived = "almost_done"
        elif prog >= 50:
            derived = "in_progress"
        elif prog >= 25:
            derived = "task_assigned"
        else:
            derived = "submitted"
        fields.append("status = ?")
        values.append(derived)
    else:
        if isinstance(status, str) and status in allowed:
            fields.append("status = ?")
            values.append(status)
    if not fields:
        return jsonify({"error":"no valid fields"}), 400
    values.append(issue_id)
    conn = get_db_connection()
    cur = conn.cursor()
    cur.execute(f"UPDATE issues SET {', '.join(fields)} WHERE id = ?", values)
    conn.commit()
    row = cur.execute("SELECT id, status, progress FROM issues WHERE id = ?", (issue_id,)).fetchone()
    conn.close()
    if not row:
        return jsonify({"error":"not found"}), 404
    return jsonify(dict(row))

@app.route("/api/issues/<int:issue_id>", methods=["DELETE"])
@app.route("/api/issues/<int:issue_id>/", methods=["DELETE"])  # tolerate trailing slash
def delete_issue(issue_id: int):
    require_admin()
    conn = get_db_connection()
    cur = conn.cursor()
    # Soft delete: mark deleted=1
    cur.execute("UPDATE issues SET deleted = 1 WHERE id = ?", (issue_id,))
    deleted = cur.rowcount
    conn.commit()
    conn.close()
    if deleted == 0:
        resp = jsonify({"error":"not found"})
        resp.headers["Cache-Control"] = "no-store"
        return resp, 404
    resp = jsonify({"deleted": issue_id})
    resp.headers["Cache-Control"] = "no-store"
    return resp

@app.route("/api/issues", methods=["DELETE"])  # fallback: allow ?id= or JSON {id}
def delete_issue_fallback():
    require_admin()
    issue_id = request.args.get("id")
    if not issue_id:
        data = request.get_json(silent=True) or {}
        issue_id = data.get("id")
    try:
        issue_id = int(issue_id)
    except Exception:
        resp = jsonify({"error":"missing or invalid id"})
        resp.headers["Cache-Control"] = "no-store"
        return resp, 400
    return delete_issue(issue_id)

# Extra-safe delete endpoint that some environments accept: /api/issues/delete (DELETE or POST)
@app.route("/api/issues/delete", methods=["DELETE", "POST"])
def delete_issue_alt():
    require_admin()
    issue_id = request.args.get("id")
    if not issue_id:
        data = request.get_json(silent=True) or {}
        issue_id = data.get("id")
    try:
        issue_id = int(issue_id)
    except Exception:
        resp = jsonify({"error":"missing or invalid id"})
        resp.headers["Cache-Control"] = "no-store"
        return resp, 400
    return delete_issue(issue_id)

@app.route("/api/issues/delete", methods=["OPTIONS"])  # preflight
def options_delete_alt():
    resp = jsonify({})
    resp.headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,PATCH,DELETE,OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Admin-Token"
    resp.headers["Cache-Control"] = "no-store"
    return resp, 204

# Final compatibility: GET /api/issues/delete?id=7 (admin only)
@app.route("/api/issues/delete", methods=["GET"])
def delete_issue_alt_get():
    require_admin()
    issue_id = request.args.get("id")
    try:
        issue_id = int(issue_id)
    except Exception:
        resp = jsonify({"error":"missing or invalid id"})
        resp.headers["Cache-Control"] = "no-store"
        return resp, 400
    return delete_issue(issue_id)
# Explicit OPTIONS handlers for CORS/preflight safety on some setups
@app.route("/api/issues/<int:issue_id>", methods=["OPTIONS"])
@app.route("/api/issues/<int:issue_id>/", methods=["OPTIONS"])  # tolerate trailing slash
def options_issue_id(issue_id: int):
    resp = jsonify({})
    resp.headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,PATCH,DELETE,OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Admin-Token"
    resp.headers["Cache-Control"] = "no-store"
    return resp, 204

@app.route("/api/issues", methods=["OPTIONS"])
def options_issues():
    resp = jsonify({})
    resp.headers["Access-Control-Allow-Methods"] = "GET,POST,PUT,PATCH,DELETE,OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Admin-Token"
    resp.headers["Cache-Control"] = "no-store"
    return resp, 204

# ----- Dedicated route for admin panel -----
@app.route("/admin", methods=["GET"])
def admin_panel():
    return send_from_directory(FRONTEND_DIR, "admin.html")

# ----- Serve frontend files so you can open http://localhost:5000 -----
@app.route("/", defaults={"path": "index.html"})
@app.route("/<path:path>")
def serve_frontend(path: str):
    # Only serve files that exist; otherwise fall back to index.html
    target = os.path.join(FRONTEND_DIR, path)
    if os.path.isfile(target):
        directory = os.path.dirname(target)
        filename = os.path.basename(target)
        resp = send_from_directory(directory, filename)
        # Avoid caching HTML documents to reflect latest data/UI
        if filename.endswith('.html'):
            try:
                resp.headers["Cache-Control"] = "no-store"
            except Exception:
                pass
        return resp
    # default to index.html
    resp = send_from_directory(FRONTEND_DIR, "index.html")
    try:
        resp.headers["Cache-Control"] = "no-store"
    except Exception:
        pass
    return resp

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port)