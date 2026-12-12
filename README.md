# The Brew Room — Autonomous AI Café ☕✨

An autonomous, full-stack café kiosk and executive operations platform powered by **Google Gemini**, **Node.js / Express**, and a **multi-agent backend**. Customers speak naturally to **Luma**, an AI voice barista, to browse, ask for mood-based recommendations, confirm multi-item orders, and track real-time preparation—while owners monitor revenue, demand heatmaps, inventory, and AI insights from a secured analytics dashboard.

> **Live Demo:** *(Add your Render URL here once deployed, e.g. `https://the-brew-room.onrender.com`)*  
> **Owner Portal:** `/owner` *(protected by rate-limited authentication)*

---

## ✨ Key Features

### 1. Customer Kiosk (`/`)
- **Voice-Activated AI Barista ("Luma"):** Continuous Web Speech API listening (`en-IN` wake phrases: *"Hi Luma"*, *"Hey Luma"*, *"Hello Luma"*), live interim transcript feedback bubble, and spoken TTS replies with microphone auto-pause to avoid self-triggering.
- **Confirmation-First Order Flow:** Multi-item spoken or tapped orders open an itemized summary modal (items, quantities, prices, total, estimated prep time) allowing customers to confirm, add more items, or cancel before stock is deducted.
- **Mood-Based Discovery:** Handles indecisive requests (*"I'm not sure"*, *"something hot"*, *"something cold"*) with tailored in-stock suggestions.
- **Real-Time Order Board & Kitchen View:** Live `Preparing` → `Ready` ticket queue, acoustic Web Audio API confirmation chime, and automated coffee/sandwich prep state transitions.
- **Strict Data Isolation:** Zero stock counts or revenue metrics are ever sent to or displayed on the customer kiosk.

### 2. Multi-Agent Backend (`/server/agents`)
Requests flow through a coordinated orchestrator pipeline with deterministic fallbacks when offline or rate-limited:
- **Luma Orchestrator (`john.js`):** Manages conversation state, per-visitor hourly rate limits, mood discovery, pending order merging/confirmation, and Gemini dialogue.
- **Order Agent (`orderAgent.js`):** Structured JSON extraction via Gemini with a multi-item English/Hinglish local keyword fallback (`"ek chai"`, `"do cold coffee"`).
- **Inventory Agent (`inventoryAgent.js`):** Validates stock before confirmation, performs atomic reservations on placement, and suggests same-category substitutes for sold-out items.
- **Wait-Time Agent (`waitTimeAgent.js`):** Calculates dynamic prep estimates (`2 min` per beverage, `5 min` per food item, `+2 min` per order ahead in queue).
- **Entertainment Agent (`entertainmentAgent.js`):** Serves non-repeating coffee puns while orders brew.
- **Insights Agent (`insightsAgent.js`):** Summarizes compact KPIs into executive observations and one priority action, protected by a 1-hour cache and daily API quota cap.

### 3. Secured Owner Portal (`/owner`)
- **Authentication & Rate Limiting:** Password login protected by HMAC-SHA256 signed `httpOnly`, `sameSite: 'strict'` cookies and a 5-attempt / 15-minute IP rate limiter (`server/middleware/auth.js`).
- **Interactive Analytics (Local Chart.js):** Day / Week / Month / Year period comparisons, KPI deltas (Revenue, Orders, AOV), revenue trend lines, Top 5 / Slowest 5 rankings, category breakdowns, and a 7×24 hourly demand heatmap.
- **Live Operations:** One-click inventory replenishment and a live multi-agent handover activity log.

### 4. Interchangeable Data Layer (`/server/db`)
- **Local JSON Store (`DATA_STORE=local`):** Zero-cost file-backed persistence with atomic writes and automatic 12-month demo data seeding on empty startup.
- **Google Cloud Firestore (`DATA_STORE=firestore`):** Production adapter storing historical data as compact daily summary documents.

---

## 🛠 Tech Stack

- **Backend:** Node.js (v20+, ESM), Express 5, `cookie-parser`, `dotenv`
- **AI & Voice:** Google Gemini REST API (`gemini-1.5-flash`), Web Speech API (`SpeechRecognition` & `speechSynthesis`), Web Audio API
- **Frontend & Charts:** Vanilla HTML/CSS/JS, Chart.js (served locally via `/vendor/chart.js`)
- **Database:** Local JSON Store / Google Cloud Firestore (`@google-cloud/firestore`)

---

## 🚀 Run Locally

### Prerequisites
- Node.js **v20+**
- Optional: A free [Google AI Studio](https://aistudio.google.com/) Gemini API key *(works with local deterministic fallback even without a key)*

### Setup
```bash
npm install
cp .env.example .env
```

Edit `.env` with your values:
```env
PORT=3000
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-1.5-flash
OWNER_PASSWORD=your_owner_password
SESSION_SECRET=your_random_hmac_secret
DATA_STORE=local
DAILY_GEMINI_CAP=100
```

Start the server (auto-seeds 12 months of sample analytics if the local database is empty):
```bash
npm run dev
```

- **Customer Kiosk:** `http://localhost:3000`
- **Owner Portal:** `http://localhost:3000/owner`

---

## ☁️ Free Cloud Deployment (Render)

Included [`render.yaml`](./render.yaml) enables `$0/month` deployment on Render using the local JSON store with automatic demo seeding:

1. Push this repository to GitHub.
2. On [Render](https://render.com), create a **New Web Service** connected to your repo.
3. Configure:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/healthz`
4. Set Environment Variables (`NODE_ENV=production`, `DATA_STORE=local`, `GEMINI_MODEL=gemini-1.5-flash`, `DAILY_GEMINI_CAP=100`, `OWNER_PASSWORD`, `SESSION_SECRET`, and `GEMINI_API_KEY`).

---

## 👤 Author

**Vikram Solanki** — [GitHub](https://github.com/Vikram-Solanki)
