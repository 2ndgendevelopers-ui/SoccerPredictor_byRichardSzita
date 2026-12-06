# Soccer Predictor by John

![Football Analytics](https://img.shields.io/badge/Football-Analytics-brightgreen)
![React & Vite](https://img.shields.io/badge/Frontend-React%20%2B%20Vite-blue)
![Node.js & Express](https://img.shields.io/badge/Backend-Node.js%20%2B%20Express-green)
![Gemini AI](https://img.shields.io/badge/AI-Gemini%20Dual%20API-orange)
![Firebase](https://img.shields.io/badge/Database-Firebase%20Firestore-yellow)

## 🏆 Project Overview

**Soccer Predictor by John** is a state-of-the-art, full-stack football analytics and match forecasting platform. Designed for sports analysts, bettors, and enthusiasts, the application combines quantitative machine learning models, Poisson distribution xG modeling, ELO rating dynamics, and dual Gemini AI integration to deliver institutional-grade match predictions, automated bet slip optimization, and real-time score tracking.

Built with a responsive mobile-first architecture, it features custom U-notch top event cards, animated hamburger navigation, a dynamic Day Picker, sparkling Uiverse-styled generation buttons, and an honest Won & Lost scoreboard that automatically grades finished matches.

---

## 🎯 Core Features & Architecture

### 📥 1. Real-Time Data Synchronization & Filtering
- Automated syncing with live Football-Data and ESPN API feeds.
- Automatic exclusion of legacy 2024 matches from the active dashboard view while preserving historical data.
- Intelligent fixture deduplication and team name canonicalization.

### ⚽ 2. Interactive Match Explorer & Dashboard
- **Top Events Showcase**: Interlocking U-notch silhouette layout highlighting marquee fixtures with live odds and probabilities.
- **League & Date Filters**: Multi-league support (Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Eredivisie, etc.) paired with an interactive 7-day horizontal Date Scroller.
- **Match Cards**: Rich club crests, short codes, home/draw/away win probabilities, and quick-add market strips.

### 📝 3. Slip Builder & AI Generator
- **Day Picker**: Convenient horizontal date picker inside the slip builder.
- **Sparkling Generator**: Custom Uiverse-styled **"Generate Slip"** button with animated sparkles and gradient hover effects.
- **Accumulator & System Bets**: Build single, accumulator, or system bets with total odds calculation and AI missing-leg assessments.

### 📊 4. Won & Lost: The Honest Scoreboard
- Automatically grades finished matches against user-tracked picks and slips as **Won**, **Lost**, or **Pending**.
- Real-time win rate, yield percentage, and overall profit/loss tracking.
- One-click sync and re-grade capabilities to ensure up-to-date accuracy.

### 🤖 5. Dual Gemini AI Integration & Analyst Briefs
- Server-side integration with `@google/genai`.
- **Dual API Key Support**: Automatic round-robin rotation and fallback across `GEMINI_API_KEY` and `GEMINI_API_KEY_2` for high availability and zero rate-limit bottlenecks.
- **Pre-Match Dossiers**: Generates deep quantitative AI analyst briefs evaluating tactical pillars, recent form, and expected goals.

### 🔥 6. Persistent Storage & Authentication
- Powered by Firebase Firestore for robust cloud persistence of user tracking, slips, and settings.
- Secure server-side proxy routes and resilient local JSON fallback.

---

## 🚀 Installation & Setup

1. **Clone the Repository**:
   ```bash
   git clone <repository-url>
   cd soccer-predictor-john
   ```

2. **Install Dependencies**:
   ```bash
   npm install
   ```

3. **Configure Environment Secrets**:
   Copy `.env.example` to `.env` and configure your keys:
   ```env
   GEMINI_API_KEY=your_primary_gemini_api_key
   GEMINI_API_KEY_2=your_secondary_gemini_api_key
   FOOTBALL_DATA_API_KEY=your_football_data_key
   PORT=3000
   ```

4. **Run the Development Server**:
   ```bash
   npm run dev
   ```

5. **Build for Production**:
   ```bash
   npm run build
   ```

---

## 📁 Project Structure

```text
├── api/                   # Serverless build output
├── public/                # Static assets & crests
├── server.ts              # Express backend & API proxy
├── src/
│   ├── components/        # React UI components (Dashboard, SlipBuilder, Header, etc.)
│   ├── services/          # Gemini AI, Football-Data, and Tracker services
│   ├── utils/             # Prediction engine, ELO calculator, slip optimizer
│   ├── types/             # TypeScript interfaces & definitions
│   ├── App.tsx            # Main application router and state controller
│   └── main.tsx           # React DOM entry point
├── firebase.json          # Firebase hosting & Firestore configuration
├── firestore.rules        # Firestore security rules
├── package.json           # Project dependencies & build scripts
└── vite.config.ts         # Vite configuration
```

---

## 📄 Requirements

- Node.js 18+ / 20+
- npm or bun
- Gemini API Key(s) (`GEMINI_API_KEY` & `GEMINI_API_KEY_2`)

---

## 🎉 Acknowledgments

- Football-Data.co.uk & ESPN for fixture data feeds.
- Google Gemini API for quantitative AI analysis and brief generation.
- Tailwind CSS and Lucide React for UI design systems.
