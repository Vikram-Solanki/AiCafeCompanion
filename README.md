# The Brew Room Autonomous Café ☕✨

A staffless, autonomous underwater-themed café powered by Google Gemini and Express. Luma is an AI barista who listens to customer orders, recommends in-stock items, coordinates an autonomous fulfillment rail, and provides business analytics through an authenticated owner portal.

---

## 🌊 System Architecture

### 1. Multi-Agent AI System (`/server/agents`)
- **Luma (Orchestrator)**: Gemini-powered barista using function calling. Keeps all spoken voice replies to 1–2 friendly, natural sentences.
- **Order Agent**: Gemini-powered conversational parser for natural language, Hinglish, quantities, and beverage variations, mapping them to exact menu items.
- **Inventory Agent**: Deterministic stock checks, atomic reservations, sold-out guards, and intelligent substitute recommendations.
- **Wait-Time Agent**: Dynamic wait estimation (2 mins per drink, 5 mins per food item, plus 2 mins per preparing queue item).
- **Entertainment Agent**: Serves curated coffee puns and riddles to entertain customers while orders brew.
- **Insights Agent**: Gemini-powered executive analytics delivering operational highlights, shift prep recommendations, and menu trends with 1-hour in-memory caching.

### 2. Dual Database Architecture (`/server/db`)
- **Local JSON Data Store (`DATA_STORE=local`)**: Fast file-backed store (`/data/cafe_db.json`) for local offline development.
- **Google Cloud Firestore (`DATA_STORE=firestore`)**: Fully scalable cloud persistence for production on Google Cloud Run. In Firestore, 12-month sample history is stored compactly as ~365 daily summary documents (counts per hour per item and revenue) rather than individual order documents, keeping queries instantaneous and database costs minimal.

### 3. Customer Kiosk (`/public/index.html`)
- Underwater aesthetic with seafoam gradients, ambient rising bubbles, and swaying flora.
- Luma silhouette with an interactive glowing pearl orb responding to speech states (waiting, listening, thinking, speaking).
- Continuous speech recognition (en-IN / en-GB / en-US) waking on "Hi Luma", "Hey Luma", or "Hello Luma".
- Real-time preparation & ready board showing sequential order IDs (e.g., A101, A102).
- Zero customer-facing stock numbers or sales data.

### 4. Owner Portal (`/owner`)
- Protected by rate-limited login (max 5 attempts per 15 minutes per IP) and HMAC-SHA256 signed session cookies.
- Time filters (Day, Week, Month, Year, custom date anchor, sample data toggle).
- Key Performance Indicators (Revenue, Orders, Average Order Value with previous period comparisons).
- Interactive Chart.js revenue trend lines, product rankings (Top 5 / Slowest 5), category doughnut charts, and 7×24 hourly demand heatmaps.
- One-click stock replenishment and live agent activity stream.

---

## 🚀 Getting Started Locally

### Prerequisites
- Node.js v20+ installed
- Google Gemini API key

### 1. Installation
```bash
npm install
```

### 2. Configuration
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Fill in your configuration:
```env
PORT=3000
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-1.5-flash
OWNER_PASSWORD=your_secure_password
SESSION_SECRET=your_random_hmac_secret
DATA_STORE=local
DAILY_GEMINI_CAP=100
```

### 3. Seed Sample Order History
```bash
npm run seed
```
To clear sample orders:
```bash
npm run seed:reset
```

### 4. Start Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) for the Customer Kiosk, or [http://localhost:3000/owner](http://localhost:3000/owner) for the Owner Portal.

---

## ☁️ Deployment to Google Cloud Run

### Key Production Features
1. **Container Ready**: Listens on `0.0.0.0` and `process.env.PORT` (defaults to 3000).
2. **Reverse Proxy Trust**: Configured with `app.set("trust proxy", 1)` for Cloud Run TLS termination.
3. **Session Cookie Security**: In production (`NODE_ENV=production`), session cookies enforce `httpOnly: true`, `sameSite: 'strict'`, and `secure: true`.
4. **Health Check**: Endpoint at `/healthz` returns `200 ok` for container liveliness probes.
5. **Stateless Enforcement**: Local JSON data store refuses to run in production; `DATA_STORE=firestore` is required.
6. **Debug Shielding**: Debug panels (`?debug=1`) are disabled on the public customer kiosk in production and accessible only within the authenticated owner dashboard.

### Deploy Command (Google Cloud CLI)
```bash
gcloud run deploy johns-autonomous-cafe \
  --source . \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars NODE_ENV=production,DATA_STORE=firestore,GEMINI_MODEL=gemini-1.5-flash \
  --set-secrets GEMINI_API_KEY=gemini-key:latest,OWNER_PASSWORD=cafe-owner-pw:latest,SESSION_SECRET=cafe-session-secret:latest
```
