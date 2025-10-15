# RoadCare – Citizen Road Maintenance Reporter

Beginner-friendly full‑stack app where citizens can report road issues (with photo, location) and the city team can track, update status/progress, and receive email alerts.

## Features
- Report an issue with optional photo and precise location (auto-filled).
- Reverse geocoding (backend endpoint; Mappls if configured, else OpenStreetMap Nominatim).
- Recent Reports list with status pill and progress bar.
- “Show All” and manual Refresh button; auto-refresh on tab focus.
- Admin Panel (token protected): update status/progress, delete reports.
- Soft delete (kept in DB but hidden from lists).
- Email notification on new reports (supports attaching photo).

## Run locally (Windows PowerShell)

```powershell
cd D:\proj2\backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
py -m pip install -r requirements.txt

# Optional: email + admin token
$env:SMTP_HOST = "smtp.gmail.com"
$env:SMTP_PORT = "587"
$env:SMTP_USER = "your@gmail.com"            # use Gmail App Password
$env:SMTP_PASS = "YOUR_16_CHAR_APP_PASSWORD"
$env:EMAIL_TO   = "roadcareteambwu@gmail.com"  # default if not set
$env:EMAIL_FROM = "Roadcare <your@gmail.com>"
$env:ADMIN_TOKEN = "your-strong-secret"
# Optional: backend reverse geocode via Mappls if you have a key
$env:MAPPLS_MAPS_KEY = "YOUR_MAPPLS_KEY"

py app.py
```

Open: `http://localhost:5000`

- Main page: submit reports and view Recent Reports.
- Admin panel: `http://localhost:5000/admin` (enter your `ADMIN_TOKEN`).

## API (selected)

- `GET /api/health` → `{ "status": "ok" }`
- `GET /api/issues` → `{ "issues": Issue[] }` (filters out soft‑deleted)
- `POST /api/issues` → create report (auto-sends email if SMTP set)
- `PUT /api/issues/:id` → admin: update `{ status?, progress? }` (requires `X-Admin-Token`)
- Delete (admin; multiple compatible options):
  - `DELETE /api/issues/:id`
  - `DELETE /api/issues?id=:id`
  - `DELETE /api/issues/delete?id=:id`
  - `POST /api/issues/delete` with `{ "id": number }`
  - `GET /api/issues/delete?id=:id`
- `GET /api/reverse_geocode?lat=..&lng=..` → `{ "address": string|null }`


## Status and progress mapping
- 0–24 → `submitted`
- 25–49 → `task_assigned`
- 50–74 → `in_progress`
- 75–99 → `almost_done`
- 100 → `finished`

Progress updates in Admin auto-adjust the status based on these thresholds.

## Email setup (Gmail example)
- Enable 2‑Step Verification on your Google account.
- Create an App Password (Google Account → Security → App passwords) and use it as `SMTP_PASS`.
- Set env vars shown above and restart the backend.
- New submissions send an email to `EMAIL_TO` (defaults to `roadcareteambwu@gmail.com`).
- Photo is attached if the user uploaded one (base64 data URL).

## Notes
- Frontend is served by Flask; just run the backend and open `http://localhost:5000`.
- SQLite DB lives at `backend/roadcare.db`. A soft‑deleted issue is hidden from lists but retained.
- CORS is permissive for demo; restrict in production.

