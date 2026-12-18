<div align="center">

# 🌸 ConnectHub • Friends Space

### *One code. One link. Instant room for your circle.*

[![Open Live App](https://img.shields.io/badge/Launch_ConnectHub-Live_Site-ec4899?style=for-the-badge&logo=googlechrome&logoColor=white)](https://connecthub-client-f2r9.onrender.com)
[![Backend Status](https://img.shields.io/badge/Signaling_API-Health_Check-a855f7?style=for-the-badge&logo=render&logoColor=white)](https://real-time-communication-app-ikm3.onrender.com/health)
[![PWA Ready](https://img.shields.io/badge/Installable-PWA-10b981?style=for-the-badge&logo=pwa&logoColor=white)](#install-connecthub-as-an-app)

**🚀 Open the live app:** [https://connecthub-client-f2r9.onrender.com](https://connecthub-client-f2r9.onrender.com)

</div>

---

## ✨ What Makes ConnectHub Different

Most hangout apps bury you in servers, channels, calendars, and menus before you can say hello. **ConnectHub • Friends Space** strips all of that away into a warm, floral, distraction-free space designed around **private shareable rooms**:

- **Zero clutter, instant rooms:** Every hub gets a human-friendly 6-character code like `K7M-9P2` (generated without confusing `0/O/1/I` characters).
- **Invite-aware login:** Share `https://connecthub-client-f2r9.onrender.com/?code=K7M-9P2` — even if your friend hasn't signed in yet, ConnectHub remembers the code through Sign In / Sign Up and drops them right onto the pre-filled join screen.
- **Privacy-first call defaults:** Cameras always start paused when entering a room, so nobody gets caught off guard.
- **Built for real phones, not shrunk desktops:** Dedicated `Chat` and `Video` tabs on mobile keep your WebRTC streams alive while you type, with safe-area padding for modern phones and unread badges when messages land while you're watching video.
- **Install it anywhere:** Ships as a standalone Progressive Web App with custom blossom icons and an intelligent service worker that keeps static assets snappy while leaving real-time sockets untouched.

---

## 🧭 How It Works (User Journey)

```text
  Open ConnectHub (or ?code=K7M-9P2 invite link)
                      │
                      ▼
        Sign In (email or username) / Sign Up
       (invite code is carried right across!)
                      │
         ┌────────────┴────────────┐
         ▼                         ▼
   ✨ Create Hub              🔑 Join with Code
   Auto-generates             Case-insensitive code
   a unique XXX-XXX           (pre-filled if opened
   shareable code             from an invite link)
         │                         │
         └────────────┬────────────┘
                      ▼
           Private Lounge Room
   ┌──────────────────┴──────────────────┐
   ▼                                     ▼
💬 Real-Time Chat                  📹 Video & Screen
• Instant text messaging           • Multi-user WebRTC mesh
• Image & video attachments        • Camera & Mic toggles
• Live room participant count      • Screen sharing with swap
• Mobile unread message badge      • Mirror view for self-cam
```

---

## 🏗️ Architecture & Real-Time Flow

ConnectHub pairs a fast static React frontend with a lightweight Express + Socket.IO signaling & authentication server:

```text
┌───────────────────────────┐            HTTPS / REST Auth             ┌──────────────────────────────┐
│   ConnectHub Client       │  ─────────────────────────────────────▶  │   ConnectHub Server          │
│   React 19 + Vite 8 (PWA) │     /api/auth/register, login, me        │   Node.js 22 + Express 4     │
│   Hosted on Render Static │  ◀─────────────────────────────────────  │   Socket.IO 4 Signaling      │
│                           │          Signed Bearer Token             │   Hosted on Render Web       │
│  • manifest.webmanifest   │                                          │                              │
│  • sw.js (app shell)      │  ◀══════ Socket.IO (WSS / Polling) ═══▶  │  • Room code normalization   │
│  • WebRTC peer manager    │    join-room, send-message, signal       │  • Online presence tracking  │
└─────────────┬─────────────┘                                          │  • Salted scrypt auth        │
              │                                                        └──────────────────────────────┘
              │   Peer-to-Peer WebRTC Media (Audio / Video / Screen)
              │   STUN: stun.l.google.com:19302 & stun1.l.google.com:19302
              ▼
┌───────────────────────────┐
│   Other Friends in Hub    │
└───────────────────────────┘
```

1. **Authentication:** Users register or sign in via REST using Node's built-in `crypto.scryptSync` with a unique 16-byte random salt per user, verified with `crypto.timingSafeEqual`. Sessions use 7-day HMAC-SHA256 signed tokens sent both in `Authorization: Bearer` headers and Socket.IO handshakes.
2. **Room Coordination:** Room codes are normalized with `.trim().toUpperCase()` on both sides so `k7m-9p2`, ` K7M-9P2 `, and `K7M-9P2` always converge into the exact same room.
3. **Peer-to-Peer Media:** When a new participant joins, the server shares existing room members (`all-users`), peers exchange SDP offers/answers and ICE candidates via `signal`, and live audio/video streams flow directly between browsers. Screen sharing dynamically swaps the outgoing video sender track with `replaceTrack` so peers see your screen seamlessly without reconnecting.

---

## 🌟 Feature Deep Dive

| Category | Highlights |
| --- | --- |
| **Account System** | Sign Up with Display Name, Username, Email & Password; Sign In with **email or username**; show/hide password toggle; automatic session check on reload; clean logout that stops media streams and resets auth state. |
| **Hub Codes & Links** | Cryptographically random `XXX-XXX` generator (`crypto.getRandomValues`), regenerate button (`↻ New`), one-click **Copy Code** & **Copy Link** with clipboard fallback (`textarea` + `execCommand`), URL sync via `history.replaceState`. |
| **Group Chat** | Always-on room messaging powered by Socket.IO, distinct sender/receiver pastel bubbles, message timestamps, auto-scroll to newest message, photo & video file attachments rendered inline. |
| **Calling & Screen Share** | Multi-user WebRTC mesh, default camera-off join for comfort, mirrored local preview (natural orientation for shared screens), one-click **Cam**, **Mic**, and **Share** controls, automatic screen-share revert when browser stop-sharing bar is clicked. |
| **Mobile Experience** | `100dvh` full-height layout with `env(safe-area-inset-bottom)` composer spacing, `16px` mobile inputs to avoid iOS Safari auto-zoom, dedicated **`Chat` / `Video`** tabs with unread and live participant pills. |
| **PWA Craft** | Custom pink-to-purple blossom icon set (`icon.svg`, `192`, `512`, `maskable-512`, `apple-touch-icon`), `standalone` display mode, network-first navigation caching (keeps `?code=` links fresh), stale-while-revalidate static assets, bypasses `/socket.io` and cross-origin traffic. |

---

## 🔌 API & Socket.IO Reference

### REST Endpoints
| Method | Route | Purpose | Auth |
| --- | --- | --- | --- |
| `GET` | `/health` | Returns `{ status: "ok", service: "connecthub-signaling" }` | None |
| `POST` | `/api/auth/register` | Creates an account (`name`, `username`, `email`, `password`) and returns `{ token, user }` | None |
| `POST` | `/api/auth/login` | Authenticates by `identifier` (email or username) + `password` | None |
| `GET` | `/api/auth/me` | Validates Bearer token and returns the signed-in `{ user }` | Bearer Token |

### Socket.IO Events
| Direction | Event | Payload / Purpose |
| --- | --- | --- |
| Client → Server | `register-user` | Registers online display name (uses verified token identity when present) |
| Client → Server | `join-room` | Joins a normalized uppercase hub code `{ roomId, username }` |
| Server → Client | `all-users` | Sends existing room participants to initiate WebRTC offers |
| Server → Client | `user-joined` | Notifies peers in the room that a new friend arrived |
| Client ↔ Server | `signal` | Relays WebRTC SDP `offer`, `answer`, and ICE `candidate` messages |
| Client → Server | `send-message` | Broadcasts a text, image, or video message to the room |
| Server → Client | `receive-message` | Delivers incoming messages to peers in the room |
| Server → Client | `user-left` | Cleans up peer connections and video tiles when a friend disconnects |
| Server → Client | `online-users-list` | Broadcasts updated active user list |

---

## 🛠️ Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 8, Socket.IO Client 4, WebRTC, custom CSS (glassmorphism, Outfit font) |
| **Backend** | Node.js 22 (ESM), Express 4, Socket.IO 4, CORS, built-in `node:crypto` & `node:fs` |
| **App Delivery** | Web App Manifest, Service Worker API, `beforeinstallprompt`, Render Static Site + Web Service |

---

## 📁 Project Structure

```text
rtc-collab-app/
├── client/
│   ├── public/
│   │   ├── apple-touch-icon.png     # 180×180 iOS home screen icon
│   │   ├── icon-192.png             # 192×192 PWA install icon
│   │   ├── icon-512.png             # 512×512 PWA splash/store icon
│   │   ├── icon-maskable-512.png    # 512×512 adaptive Android maskable icon
│   │   ├── icon.svg                 # Scalable ConnectHub blossom icon
│   │   ├── manifest.webmanifest     # Standalone app metadata & theme
│   │   └── sw.js                    # App-shell service worker (Socket.IO safe)
│   ├── src/
│   │   ├── App.jsx                  # Auth, hub codes, chat, WebRTC & responsive UI
│   │   └── main.jsx                 # React bootstrap & service worker registration
│   ├── .env.example                 # Frontend environment template
│   ├── index.html                   # Meta tags, manifest & mobile app capabilities
│   └── package.json
├── server/
│   ├── .env.example                 # Backend environment template
│   ├── package.json
│   └── server.js                    # Express auth API + Socket.IO signaling server
├── .gitignore
└── render.yaml                      # One-click Render Blueprint deployment config
```

---

## 💻 Run Locally in 3 Steps

**Prerequisites:** Node.js `>= 22.12.0` and npm.

```bash
# 1. Clone the repository
git clone https://github.com/shreya23-beep/Real-time-communication-app.git
cd Real-time-communication-app

# 2. Start the signaling & auth server (http://localhost:5000)
npm --prefix server install
npm --prefix server start

# 3. In a second terminal, start the React frontend (http://localhost:5173)
npm --prefix client install
npm --prefix client run dev
```

Visit **http://localhost:5173** — open a second browser tab with the same hub code (and a second account) to test live messaging, media sharing, and video calling side by side.

### Available Client Scripts
- `npm --prefix client run dev` — start Vite dev server with HMR
- `npm --prefix client run build` — build production bundle into `client/dist/`
- `npm --prefix client run lint` — run `oxlint` checks
- `npm --prefix client run preview` — preview the built production bundle locally

---

## ⚙️ Environment Configuration

### Client (`client/.env`)
| Variable | Purpose | Default |
| --- | --- | --- |
| `VITE_SERVER_URL` | Public URL of your backend signaling & auth server (automatically prepends `https://` if omitted) | `http://localhost:5000` |

### Server (`server/.env`)
| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP / WebSocket server port | `5000` |
| `CLIENT_ORIGIN` | Optional comma-separated CORS allowlist for frontend domains | `*` |
| `AUTH_SECRET` | Secret key used to sign 7-day session tokens | Generated on startup |

---

## 📲 Install ConnectHub as an App

Because ConnectHub is served over HTTPS with a valid manifest, PNG icons, and service worker, you can install it directly like a native app:

- **Windows / macOS (Chrome or Edge):** Visit [connecthub-client-f2r9.onrender.com](https://connecthub-client-f2r9.onrender.com) and click the install icon in the address bar or the in-app **`📲 Install App`** button.
- **Android (Chrome):** Open the live URL and tap **`📲 Install App`** or **⋮ → Install app / Add to Home screen**.
- **iPhone / iPad (Safari):** Open the live URL and tap **Share → Add to Home Screen**.

---

## ☁️ Deploying Your Own Copy on Render

The included `render.yaml` Blueprint configures both services automatically:

1. Fork or push this repo to GitHub.
2. Open **Render Dashboard → New → Blueprint** and select the repo.
3. Render provisions:
   - **`connecthub-server`** — Node 22 Web Service (`rootDir: server`, health check `/health`, auto-generated `AUTH_SECRET`).
   - **`connecthub-client`** — Static Site (`rootDir: client`, publishes `dist`, SPA rewrite `/* → /index.html`, `Cache-Control: no-cache` on `/sw.js`, and `application/manifest+json` header on `/manifest.webmanifest`).
4. Set `VITE_SERVER_URL` on **`connecthub-client`** to your live backend URL and trigger a redeploy.
5. Optionally set `CLIENT_ORIGIN` on **`connecthub-server`** to your live frontend URL.

---

<div align="center">

Built with 🌸 for effortless hangouts — **share a code and connect in seconds.**

**[Open ConnectHub Live →](https://connecthub-client-f2r9.onrender.com)**

</div>
