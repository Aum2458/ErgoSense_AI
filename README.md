# ErgoSense AI — 24/7 Ergonomic Telemetry & Posture Guardian

![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-API-000000?logo=express&logoColor=white)
![PWA Ready](https://img.shields.io/badge/PWA-Installable-10B981)
![Vitest](https://img.shields.io/badge/Vitest-72_Tests_Passing-6E9F18?logo=vitest&logoColor=white)

**ErgoSense AI** is a cross-platform biometric ergonomics and real-time posture monitoring web platform built with **React, TypeScript, Tailwind CSS, MediaPipe Vision, Express, and MongoDB/Pusher**. It performs **100% browser-local computer vision** to calculate cervical flexion, shoulder symmetry, torso lean, and viewing distance in real time—pairing live biomechanical coaching with multi-user profile isolation, trilingual voice guidance (**English, Hindi, Gujarati**), installable **PWA** support, offline-first caching, and a PIN-protected **Admin Telemetry & Export Console**.

> **Academic Thesis & Final-Year Project Report:** Looking for the full submission-ready engineering thesis (Title Page, Certificate, Abstract, Literature Review, Biomechanical Math, System Architecture, 25-Volunteer Benchmarks, Testing & References)? See **[`THESIS_REPORT.md`](./THESIS_REPORT.md)**.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Core Biomechanical Features](#2-core-biomechanical-features)
3. [Application Screens & Routes](#3-application-screens--routes)
4. [Installation Instructions](#4-installation-instructions)
   - [For End Users](#for-end-users)
   - [For Developers](#for-developers)
5. [PWA Setup & Cross-Platform Install Guide](#5-pwa-setup--cross-platform-install-guide)
6. [Telemetry & Admin System Architecture](#6-telemetry--admin-system-architecture)
   - [System Architecture Diagram](#system-architecture-diagram)
   - [Persistence, Real-Time Sync & Offline Resilience](#persistence-real-time-sync--offline-resilience)
   - [REST API & Streaming Reference](#rest-api--streaming-reference)
   - [Admin Governance, RBAC & Data Safeguards](#admin-governance-rbac--data-safeguards)
7. [Automated Testing & Project Structure](#7-automated-testing--project-structure)

---

## 1. Project Overview

Modern screen work exposes students, developers, remote professionals, and desk workers to sustained cervical flexion ("tech neck"), asymmetric shoulder elevation, forward torso collapse, and close-range eye strain. **ErgoSense AI** solves this without requiring specialized hardware or uploading webcam video to remote servers:

- **Privacy-First Edge Vision**: Pose landmark extraction and optional local face-signature auto-switching execute entirely inside the user's browser via `@mediapipe/tasks-vision`. Raw video streams never leave the device.
- **Personalized Biomechanics**: Rather than applying rigid one-size-fits-all angles, users can capture a personal neutral baseline (cervical angle, shoulder tilt, torso inclination, and Z-depth) so deviations are scored against their natural anatomy.
- **Trilingual Accessibility**: Complete 1:1 localization across **English (`en`)**, **Hindi (`hi`)**, and **Gujarati (`gu`)** (997 synchronized translation keys per language) covering UI copy, biomechanical alerts, printable reports, install guides, and Web Speech voice coaching.
- **Offline-First & Installable**: Runs as a responsive mobile and desktop Progressive Web App with Workbox caching, queued telemetry sync, and automatic browser-local fallbacks when the backend is unreachable.

---

## 2. Core Biomechanical Features

### Real-Time Pose & Sensor Fusion Engine (`src/lib/movement-engine.ts`)
- **33-Point MediaPipe Pose Tracking**: Extracts upper-body landmarks (ears, eyes, nose, shoulders, hips) in real time with visibility confidence scoring.
- **Complementary Sensor Fusion**: Combines vision-derived cervical flexion ($\theta_{cv}$) with device orientation pitch and gyroscope rate when available:
  $$\theta_{\text{fused}} = \alpha \cdot (\theta_{\text{prev}} + \omega_{\text{gyro}} \cdot \Delta t) + (1 - \alpha) \cdot \theta_{\text{cv}}$$
- **Personalized Baseline & Z-Score Deviation**: Computes signed personal deviation $Z_i$ against calibrated neutral posture (`neutralNeckOffsetDeg`, `neutralShoulderTiltDeg`, `neutralTorsoOffsetDeg`, `baselineZDepth`, and `shoulderPixelWidth`) alongside a **30-second rolling deviation ratio ($P_{\text{dev}}$)** to prevent false alarms from brief natural movements.
- **Mode-Aware Viewing Distance Targets**:
  | Ergonomic Mode | Reference Distance | Safe Zone | Warning Upper Limit |
  | :--- | :---: | :---: | :---: |
  | **Desktop / Laptop** | `50 cm` | `45 – 70 cm` | `75 cm` |
  | **Mobile / Tablet** | `40 cm` | `35 – 60 cm` | `68 cm` |

### Biomechanical Finite State Machine (FSM) & Coaching
- **Posture States**: Transitions cleanly across `OPTIMAL`, `TRANSIENT_SHIFT`, `SUSTAINED_DEVIATION`, `SEVERE_STRAIN`, `CALIBRATING`, and `IDLE` to distinguish transient glances from sustained slouching.
- **Actionable Issue Classification**: Categorizes deviations into `Optimal`, `Neck Flexion`, `Shoulder Asymmetry`, `Torso Lean`, `Viewing Distance`, or `Multiple Deviations`, generating step-by-step body-balance cues.
- **Auto & Manual Evidence Capture**: Automatically captures timestamped posture deviation snapshots (strictly validated PNG/JPEG/WEBP raster images) and supports manual captures for clinical or personal review.
- **Floating Mini-HUD (Pop Screen)**: Launches an always-on-top Document Picture-in-Picture HUD built safely via native DOM nodes so users see their live ErgoScore and posture cues while working in other applications.
- **2-Minute Ergonomic Micro-Break Reset**: Global countdown recovery modal with keyboard (`Escape`) and backdrop dismissal to interrupt prolonged static posture.
- **Multi-User Face Auto-Switching (`src/lib/face-signature.ts`)**: Optional local facial geometry descriptors allow shared workstations to switch automatically to the enrolled user's profile and calibration baseline.

### Analytics, Video Audit, Fitness & Export Suite
- **Recorded Video Posture Audit**: Upload MP4/WebM clips for frame-by-frame MediaPipe posture analysis, fatigue trend charting, segmented timeline inspection, and JSON audit export.
- **Guided Fitness & Recovery**: Interactive posture-reset stretches and guided exercise tracking with rep/hold FSM feedback.
- **Clinical & Spreadsheet Exports**:
  - **Printable / PDF Posture Report** (`src/lib/report-pdf.ts`): Sandboxed preview (`iframe sandbox="allow-same-origin allow-modals"`) with embedded SVG ErgoScore/Neck trend chart, daily shift breakdown, and verified raster thumbnails.
  - **Formula-Safe RFC-4180 CSV & JSON Exports** (`src/lib/report-csv.ts`, `src/lib/admin-export.ts`): Neutralizes spreadsheet formula prefixes (`=`, `+`, `-`, `@`, tab, CR) while preserving genuine negative sensor measurements (such as negative device pitch/roll or shoulder tilt) and uses deferred `URL.revokeObjectURL` cleanup for reliable mobile browser downloads.

---

## 3. Application Screens & Routes

| Route | Screen | Key Capabilities |
| :--- | :--- | :--- |
| `/` | **Home Dashboard** | Live radial ErgoScore gauge, daily shift breakdown (Optimal / Moderate / High-Risk), optimal rest advisor, biometric log stream, activity feed, and shift JSON export. |
| `/monitor` | **Live AI Studio** | Real-time webcam skeleton overlay, sensor metrics (Neck, Shoulder, Torso, Distance, Z-Score), personal baseline calibration, Pop Screen HUD, and manual capture. |
| `/reports` | **Posture Reports** | Captured deviation snapshot gallery with lightbox inspection, printable/PDF report generator with sandboxed preview, and per-user CSV/JSON exports. |
| `/video-audit` | **Video Posture Audit** | Drag-and-drop video uploader, frame-by-frame MediaPipe posture extraction, timeline risk segments, and downloadable JSON audit report. |
| `/fitness-recovery` | **Fitness & Recovery** | Guided ergonomic stretches, eye-strain recovery drills, and exercise repetition feedback. |
| `/analytics` | **Analytics & Validation** | 1-day / 7-day / 30-day ErgoScore trends (with automatic local-cache fallback), formula weight breakdown, and 8-benchmark validation table with CSV export. |
| `/devices` | **Devices & Profile** | Persona & language switcher, camera/voice preferences, face signature enrollment, one-tap PWA install card, and Python sensor bridge script export. |
| `/admin` | **Admin Console** | PIN-authenticated fleet & multi-user governance dashboard, user inspection drawer, Date Range & Posture Status filtering, and per-user or fleet-wide CSV/JSON exports. |

---

## 4. Installation Instructions

### For End Users

1. **Open ErgoSense AI** in a modern browser (Chrome, Edge, Safari 16+, or Android Chrome).
2. **Allow Camera Access** when prompted in **Live AI Studio** to activate local posture tracking. Video frames stay strictly in your browser.
3. **Select Your Language & Persona**: Use the header switcher or **Devices & Profile** to pick English, Hindi, or Gujarati and match your workspace mode (Desktop or Mobile).
4. **Calibrate Your Neutral Baseline** *(Recommended)*: Sit upright in your comfortable neutral posture in **Live AI Studio** and run the quick baseline calibration for personalized Z-score alerts.
5. **Install as an App** *(Optional)*: Tap the always-visible **Install App** button in the top header bar (see the [PWA Setup Guide](#5-pwa-setup--cross-platform-install-guide) below).

### For Developers

#### Prerequisites
- **Node.js** `20.x` or later (includes `npm`)
- **Optional**: A [MongoDB Atlas](https://www.mongodb.com/atlas) URI for persistent cloud storage and [Pusher Channels](https://pusher.com/channels) credentials for multi-device WebSocket broadcasts. *(The server runs out of the box with zero external services using its built-in in-memory store and SSE fallback.)*

#### 1. Clone & Install Dependencies
```bash
git clone <your-repository-url>
cd ergosense-ai
npm install
```

#### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in any optional cloud credentials:

```bash
cp .env.example .env
```

| Variable | Required | Scope | Description |
| :--- | :---: | :---: | :--- |
| `MONGODB_URI` | Optional | Server | MongoDB Atlas connection string. Falls back to bounded in-memory ring stores if omitted. |
| `ADMIN_PIN` | Optional | Server | Dedicated PIN for `admin_ergo_00` sign-in (`POST /api/admin/auth`). Never prefix with `VITE_`. |
| `PUSHER_APP_ID` | Optional | Server | Pusher Channels App ID for real-time telemetry/fleet broadcasting. |
| `PUSHER_KEY` | Optional | Server | Pusher Channels Key (server publisher). |
| `PUSHER_SECRET` | Optional | Server | Pusher Channels Secret (server-only). |
| `PUSHER_CLUSTER` | Optional | Server | Pusher cluster region (e.g., `ap2`). |
| `VITE_PUSHER_APP_KEY` | Optional | Client | Public Pusher key used by the browser subscriber. |
| `VITE_PUSHER_CLUSTER` | Optional | Client | Public Pusher cluster used by the browser subscriber. |
| `APP_URL` | Optional | Server | Base application URL (defaults to `http://localhost:3000`). |

#### 3. Run Locally (Full-Stack Express + Vite on Port 3000)
```bash
npm run dev
```
The unified Express + Vite middleware server launches at **`http://localhost:3000`**.

#### 4. Build, Type-Check & Test
```bash
# TypeScript static validation (tsc --noEmit)
npm run lint

# Run all 9 Vitest unit & regression test suites (72 tests)
npm test

# Build optimized production bundle + Workbox PWA assets into dist/
npm run build

# Start production server serving dist/ and /api/*
npm start
```

#### 5. Production Deployment (Vercel / Node)
- **Vercel**: Preconfigured via `vercel.json`, which builds `dist/` via `npm run build`, routes `/api/(.*)` to `/api/index.ts`, and rewrites client SPA routes to `/index.html`.
- **Node / Container**: Run `npm run build` followed by `npm start` (`tsx server.ts`) with `PORT=3000` (or your host's assigned port).

---

## 5. PWA Setup & Cross-Platform Install Guide

ErgoSense AI is configured as an installable, offline-capable Progressive Web App using **`vite-plugin-pwa`** (`vite.config.ts`) and **`/public/manifest.json`**.

### Technical PWA Configuration
- **Web App Manifest (`/public/manifest.json`)**:
  - `name`: `"ErgoSense AI — 24/7 Posture Guardian"` (`short_name`: `"ErgoSense"`)
  - `display`: `"standalone"` with `display_override: ["window-controls-overlay", "standalone"]`
  - `start_url`: `"/?source=pwa"`
  - `theme_color` & `background_color`: `"#0B1120"`
  - **Icon Suite**: `/pwa-192x192.png` (`any`), `/pwa-512x512.png` (`any`), `/pwa-maskable-512x512.png` (`maskable`), `/apple-touch-icon.png`, and `/icon.svg`.
- **Service Worker (`src/main.tsx` + Workbox)**:
  - Registers via `virtual:pwa-register` (`registerType: 'autoUpdate'`, `immediate: true`) with graceful error handling in sandboxed previews.
  - Precaches JS, CSS, HTML, SVG, PNG, and font bundles (`maximumFileSizeToCacheInBytes: 6 MB`) while excluding `/api/` from SPA navigation fallback (`navigateFallbackDenylist: [/^\/api\//]`).
  - Applies `CacheFirst` runtime caching (1-year TTL) for Google Fonts stylesheets and font binaries.
- **Always-Visible Install UX (`src/hooks/usePWAInstall.ts`, `src/components/PWAInstallButton.tsx`)**:
  - Displayed directly in the top header bar on mobile (`320px+`) and desktop, plus inside the mobile drawer and **Devices & Profile** screen.
  - Switches to a compact **`Installed ✓`** badge only when running in standalone PWA mode (`display-mode: standalone` or `navigator.standalone`).
  - Never disappears when `beforeinstallprompt` is unavailable (e.g., iOS Safari, Firefox, or embedded iframes)—instead, clicking **Install App** opens an auto-detected, trilingual (**EN / HI / GU**) **Install ErgoSense AI Modal** with platform-specific steps.

### How to Install on Your Device
| Platform | Steps |
| :--- | :--- |
| **Android (Chrome / Edge)** | Tap **Install App** in the top bar to launch the native prompt—or open the browser menu (`⋮`) and choose **Install app** / **Add to Home screen**. |
| **iOS / iPadOS (Safari)** | Tap **Install App** for guided instructions, or tap the **Share** icon (`⍐`) in Safari's toolbar and choose **Add to Home Screen**. |
| **Desktop (Chrome / Edge)** | Click **Install App** in the header bar (or the install icon in the address bar) and confirm **Install** for a dedicated standalone window. |

---

## 6. Telemetry & Admin System Architecture

### System Architecture Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                     CLIENT SPA & PWA (React 19 + Vite)                     │
│                                                                            │
│  ┌──────────────────────┐   ┌────────────────────────┐   ┌──────────────┐  │
│  │ MediaPipe Pose &     │   │ MovementEngine &       │   │ Local Cache  │  │
│  │ Face Landmarker      │──▶│ Complementary Fusion   │──▶│ (localStorage│  │
│  │ (100% Browser-Local) │   │ + Personal Z-Score FSM │   │ + Offline Q) │  │
│  └──────────────────────┘   └───────────┬────────────┘   └──────┬───────┘  │
│                                         │                       │          │
│  ┌──────────────────────────────────────▼───────────────────────▼───────┐  │
│  │ ErgoMonitorContext + telemetryClient.ts (In-Memory Admin Token +     │  │
│  │ AbortController + Automatic Local-Cache Fallback + Pop-Screen HUD)   │  │
│  └──────────────────┬───────────────────────────────────▲───────────────┘  │
└─────────────────────┼───────────────────────────────────┼──────────────────┘
                      │ HTTPS REST (/api/*)               │ Pusher WS / SSE
                      ▼                                   │ (/api/stream)
┌────────────────────────────────────────────────────────────────────────────┐
│              EXPRESS API SERVER (server.ts / api/index.ts)                 │
│                                                                            │
│  ┌──────────────────────┐   ┌────────────────────────┐   ┌──────────────┐  │
│  │ Input Sanitizers     │   │ Admin Auth Middleware  │   │ Real-Time    │  │
│  │ • Finite bounds      │   │ • Server-only ADMIN_PIN│   │ Broadcaster  │  │
│  │ • Safe ISO dates     │   │ • SHA-256 timingSafeEq │   │ • Pusher SDK │  │
│  │ • Raster-only images │   │ • In-memory TTL tokens │   │ • SSE clients│  │
│  └──────────┬───────────┘   └───────────┬────────────┘   └──────────────┘  │
│             ▼                           ▼                                  │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │ Data Layer: MongoDB Atlas (Mongoose: Telemetry, WorkSession,         │  │
│  │ Screenshot, Activity) + Automatic Bounded In-Memory Ring Fallback    │  │
│  └──────────────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────────┘
```

### Persistence, Real-Time Sync & Offline Resilience
- **Strict Per-User Isolation**: Every telemetry reading, daily work session (`YYYY-MM-DD`), biometric log, posture screenshot, and activity record is tagged with a validated `userId` (`usr_ergo_01`, `usr_ergo_02`, or custom enrolled profiles). Queries and exports strictly filter by `userId` to prevent cross-user data leakage.
- **Dual-Tier Storage**:
  - **Cloud Persistence**: When `MONGODB_URI` is configured, records persist to MongoDB via four Mongoose models (`models/Telemetry.ts`, `models/WorkSession.ts`, `models/Screenshot.ts`, `models/Activity.ts`).
  - **In-Memory Ring Fallback**: If MongoDB is not configured or temporarily disconnected, `server.ts` seamlessly maintains bounded in-memory stores (capped at 5,000 telemetry records, 250 user profiles, and 100 fleet stations) so the application stays fully functional.
- **Offline-First Client Fallback**:
  - Outgoing telemetry queues in browser `localStorage` (`ergosense_offline_queue_v2_<userId>`) and batch-syncs via `POST /api/sync` (up to 250 sanitized records per batch).
  - `fetchTelemetryHistory` maintains an in-memory cache per `(userId, timeframe)` and automatically synthesizes trend buckets from browser-local biometric logs and latest telemetry whenever the backend is temporarily offline, cancelling superseded requests cleanly via `AbortController`.
- **Real-Time Channels**: Broadcasts live telemetry, fleet updates, screenshots, and user activity via **Pusher Channels** (`ergosense-channel`) with a built-in **Server-Sent Events (`GET /api/stream`)** stream and heartbeat fallback.

### REST API & Streaming Reference

All JSON endpoints follow a uniform response envelope: `{ success: boolean, data: T | null, message: string }`.

| Method | Endpoint | Access | Purpose |
| :--- | :--- | :---: | :--- |
| `GET` | `/api/health` | Public | Returns server operational status, MongoDB connectivity, Pusher state, active SSE streams, and user count. |
| `GET` | `/api/users` | Public | Lists non-admin user profiles (including local face descriptors for shared-desk auto-switching). |
| `POST` | `/api/users` | Public* | Creates or updates a user profile (`admin_ergo_00` writes require admin auth). |
| `PUT` | `/api/users/:userId/baseline` | Public* | Persists calibrated `PersonalBaseline` parameters for a user (`admin_ergo_00` protected). |
| `PUT` | `/api/users/:userId/face-signature` | Public* | Stores or updates local facial geometry descriptors (`admin_ergo_00` protected). |
| `GET` | `/api/telemetry` | Public | Returns latest telemetry, raw history records, and bucketed trend series for `days=1\|7\|30` & `userId`. |
| `POST` | `/api/telemetry` | Public | Ingests a sanitized telemetry frame, updates per-user latest state, and broadcasts in real time. |
| `POST` | `/api/sync` | Public | Batch-syncs offline-queued telemetry records (filters invalid payloads; max 250 per call). |
| `GET` | `/api/work-sessions` | Public | Retrieves today's daily shift work distribution and multi-day history for `userId`. |
| `POST` | `/api/work-sessions` | Public | Non-destructively merges and persists daily optimal/moderate/high-risk work seconds. |
| `GET` | `/api/screenshots` | Public | Lists verified raster posture captures scoped to `userId`. |
| `POST` | `/api/screenshots` | Public* | Validates raster image MIME (`png`/`jpeg`/`webp` base64) and stores a deviation capture. |
| `DELETE` | `/api/screenshots/:id` | Public* | Deletes a screenshot scoped to `userId` (`admin_ergo_00` captures require admin auth). |
| `GET` | `/api/activities` | Public | Fetches recent per-user ergonomic and session activity entries. |
| `POST` | `/api/activities` | Public | Appends a user activity entry and broadcasts it over real-time channels. |
| `GET` | `/api/fleet` | Public | Lists ergonomic workstation fleet statuses. |
| `POST` | `/api/fleet` | Public | Updates a workstation's occupancy, score, cervical/shoulder angles, and FSM state. |
| `GET` | `/api/stream` | Public | Server-Sent Events (SSE) stream for live telemetry, fleet, screenshot, and heartbeat events. |
| `POST` | `/api/admin/auth` | Public | Verifies server-side `ADMIN_PIN` using constant-time SHA-256 comparison and issues a bearer token. |
| `POST` | `/api/admin/logout` | Admin | Revokes the active admin session token on the server. |
| `GET` | `/api/admin/users` | **Admin** | Aggregated telemetry, shift summaries, log counts, and screenshot totals for all users. |
| `GET` | `/api/admin/users/:userId` | **Admin** | Deep per-user detail dataset (baseline, work history, telemetry, biometric logs, screenshots). |

*\*Protected against unauthorized mutation of the dedicated `admin_ergo_00` account.*

### Admin Governance, RBAC & Data Safeguards
- **Dedicated Admin Account Separation (`src/lib/role-access.ts`)**: The administrator identity (`admin_ergo_00`) is isolated from regular user switchers and cannot be persisted to `localStorage` as the default startup profile.
- **Server-Side PIN Auth & In-Memory Session Tokens**:
  - `POST /api/admin/auth` verifies the PIN strictly on the server via `crypto.timingSafeEqual` over SHA-256 digests and issues a random 256-bit bearer token (`adm_<hex>`) stored in a server-side session map (12-hour TTL, max 50 active sessions with automatic pruning).
  - The frontend stores the admin token strictly in JavaScript module memory (`inMemoryAdminSessionToken`)—never in `localStorage` or `sessionStorage`—and attaches `X-Ergo-Role: admin` and `X-Ergo-Admin-Token` headers (explicitly allowed in CORS configuration) to `/api/admin/*` requests.
- **Filtered Export Parity**: The Admin user detail drawer applies identical Date Range (`Today`, `7d`, `30d`, `All`) and Posture Status (`All`, `Optimal`, `Attention`, `Severe`) filters across the UI preview, Detailed CSV, Summary CSV, and Full JSON exports.
- **Shared Input & Export Sanitizers (`src/lib/input-sanitizers.ts`)**:
  - `safeIsoTimestamp` / `safeTimestampMs`: Eliminates invalid-date crashes and non-deterministic sort comparators.
  - `safeFiniteNumber` / `safeFixed`: Clamps all incoming biometric angles and scores to valid physical bounds.
  - `isSafeRasterImageDataUrl`: Enforces strict `data:image/(png|jpeg|jpg|webp);base64,...` captures with an 8 MB ceiling, rejecting SVG or non-image URLs in both the API and printable reports.
  - `escapeSafeCsvCell`: RFC-4180 quoting with spreadsheet formula neutralization that preserves genuine negative numeric readings.

---

## 7. Automated Testing & Project Structure

### Automated Test Suite (Vitest — 9 Suites, 72 Tests)

Run all tests with `npm test` (`vitest run`):

| Test File | Coverage |
| :--- | :--- |
| `src/lib/movement-engine.test.ts` | Cervical/torso/shoulder biomechanics, complementary fusion, personal Z-scores, distance targets, and FSM transitions (20 tests). |
| `src/lib/live-ergo-metrics.test.ts` | Daily shift tracking, pause reasons, and optimal micro-break rest urgency calculations (16 tests). |
| `src/lib/role-access.test.ts` | Admin vs. regular user visibility rules, route access guards, and `admin_ergo_00` isolation (10 tests). |
| `src/lib/input-sanitizers.test.ts` | Timestamp parsing, numeric clamping, raster image validation, formula-safe CSV escaping, in-memory admin token storage, and offline telemetry history fallback (7 tests). |
| `src/lib/admin-export.test.ts` | Server/local user merging, strict `userId` isolation, filtered CSV/JSON parity, and formula neutralization (6 tests). |
| `src/lib/face-signature.test.ts` | Local facial descriptor extraction and nearest-profile matching thresholds (4 tests). |
| `src/i18n/translations.test.ts` | Full EN / HI / GU key parity verification (997 keys per language) and localized biomechanical translation helpers (4 tests). |
| `src/lib/report-pdf.test.ts` | Biometric trend computation, printable HTML/SVG generation, per-user isolation, and SVG thumbnail rejection (3 tests). |
| `src/lib/report-csv.test.ts` | Per-user report CSV generation and RFC-4180 cell formatting (2 tests). |

### Repository Layout

```text
.
├── server.ts                  # Express backend, API routes, MongoDB/in-memory stores, Pusher & SSE
├── api/index.ts               # Vercel serverless API entrypoint
├── models/                    # Mongoose schemas (Telemetry, WorkSession, Screenshot, Activity)
├── public/                    # manifest.json, PWA icons (192/512/maskable/apple-touch), icon.svg
├── vite.config.ts             # Vite 8 + Tailwind CSS v4 + vite-plugin-pwa (Workbox) config
├── vercel.json                # Production SPA + API rewrite rules
├── .env.example               # Environment variable template (safe placeholders)
└── src/
    ├── App.tsx                # Root shell, route orchestration, 2-min reset modal, Pop-Screen bridge
    ├── main.tsx               # React entrypoint + PWA service worker registration
    ├── context/               # ErgoMonitorContext (camera, vision loop, calibration, telemetry sync)
    ├── components/            # DashboardShell, PWAInstallButton, BiometricLogPanel, UserActivityFeed, etc.
    ├── hooks/                 # usePWAInstall (beforeinstallprompt, standalone detection, fallback)
    ├── i18n/                  # LanguageContext + 997-key EN / HI / GU translation dictionaries
    ├── lib/                   # movement-engine, live-ergo-metrics, face-signature, role-access,
    │                          # input-sanitizers, report-csv, report-pdf, admin-export, pose-landmarker
    ├── screens/
    │   ├── dashboard/         # HomeDashboard, LiveMonitorPage, PostureReportsPage, VideoAuditPage,
    │   │                      # FitnessRecoveryPage, AnalyticsPage, DevicesProfilePage, AdminPanelPage
    │   └── public/            # Public landing, features, how-it-works, technology, privacy, auth
    ├── services/              # telemetryClient (API client, localStorage isolation, offline fallback)
    └── types/                 # Shared TypeScript ergonomic & telemetry domain interfaces
```

---

## License

Built for academic, portfolio, and ergonomic wellness research use. Ensure proper camera privacy disclosures and secure `ADMIN_PIN` / `MONGODB_URI` environment configuration before public deployment.
