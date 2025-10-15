# RoadCare – Citizen Road Maintenance Reporter

Beginner-friendly demo showing how citizen feedback can link to road maintenance efforts.

What you get:
- Static frontend (Netlify)
- Python Flask backend with SQLite (Render)

## 1) Local quick start

Backend:

```bash
cd backend
python -m venv .venv
. .venv/Scripts/activate  # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
python app.py
```

Frontend:

- Open `frontend/index.html` in your browser (double-click) OR deploy to Netlify.

By default the frontend calls `/api/...`. If opened from file://, requests won’t reach the backend. For a quick local test, run a small static server from the repo root so `/api` hits the Flask app:

```bash
# Terminal 1: backend
cd backend && python app.py

# Terminal 2: simple static server from repo root (Python 3)
cd ..
python -m http.server 8080 --directory frontend
# Visit http://localhost:8080 (but note: /api won’t proxy locally unless you configure a proxy)
```

For local end-to-end, use the frontend in Netlify Dev or just deploy.

## 2) Deploy backend (Render)

1. Push this repo to GitHub.
2. On Render, create a new Web Service:
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `gunicorn app:app`
   - Root Directory: `backend`
   - Instance: Free
3. After deploy, note your backend URL, e.g. `https://your-app.onrender.com`.

## 3) Deploy frontend (Netlify)

1. Push this repo to GitHub.
2. On Netlify, create a new site from Git.
3. Build settings:
   - Build command: (leave empty)
   - Publish directory: `frontend`
4. Edit `netlify.toml` and replace `YOUR-RENDER-BACKEND` with your Render host.
5. Deploy. Now `https://yoursite.netlify.app` will call your backend via `/api/...`.

## API

- `GET /api/health` → `{ status: "ok" }`
- `GET /api/issues` → `{ issues: Issue[] }`
- `POST /api/issues` body JSON:

```json
{
  "name": "Alex",
  "email": "alex@example.com",
  "phone": "+1 555 123 4567",
  "location_text": "Near 5th Ave & Maple St",
  "lat": 12.9716,
  "lng": 77.5946,
  "category": "pothole",
  "description": "Big pothole in right lane",
  "photo_url": "https://..."
}
```

Response: `{ id: number }`

## Notes

- SQLite file `roadcare.db` is created at runtime. Render ephemeral disks reset on redeploy; for persistence, use a managed DB (PostgreSQL). For this demo, SQLite is fine.
- CORS is enabled for `*` by default in this sample; restrict origins for production.


