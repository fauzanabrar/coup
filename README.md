# Coup — Tabletop Card Game (Solo + Bun Multiplayer)

A 4-player browser card game inspired by **Coup**, featuring both **Solo vs AI** mode and **Online Multiplayer Rooms** powered by **Bun** native WebSockets (`Bun.serve`).

---

## Quick Start (Local Development)

> Requires **Bun 1.1+** (zero `npm install` or build step needed).

1. **Start the server:**
   ```bash
   bun run start
   # or auto-reload while editing:
   bun run dev
   ```
   Open <http://localhost:3000> in your browser.
   - By default you start in **Solo match** against 3 AI opponents.
   - Click the top-center **`🌐 Solo match`** pill to **Create Room** or **Join Room** (share the room code or `?room=CODE` link across browser tabs/devices!).

2. **Run automated tests:**
   ```bash
   bun test
   ```

---

## Deploying to Oracle Cloud with Coolify

This project includes a ready-to-deploy [Dockerfile](file:///e:/code/coup/Dockerfile) (works on both Oracle Cloud **ARM64 Ampere** and **x86_64** instances):

1. Push this repository to GitHub/GitLab.
2. In **Coolify**, create a new **Application** from your repo:
   - **Build Pack:** `Dockerfile`
   - **Port Exposes:** `3000`
   - **Healthcheck Path:** `/health` (already wired in `Dockerfile` and `server/index.js`)
3. Attach your domain with **HTTPS (`https://`)** enabled in Coolify—the client automatically uses `wss://` WebSockets when served over HTTPS, with 25-second heartbeats so Traefik/Oracle NAT won't drop idle turns.
4. Make sure ports `80` and `443` are allowed in your **Oracle Cloud VCN Security List** and VM firewall.

---

## Project Structure

```text
coup/
├── index.html                  # Page layout & modal shells
├── package.json                # bun start / dev / test scripts
├── Dockerfile                  # Coolify production container (oven/bun:1-alpine)
├── server/                     # Bun authoritative multiplayer backend
│   ├── index.js                # Bun.serve HTTP static server, /health & /ws
│   ├── roomManager.js          # Room creation, join, reconnect tokens, host controls
│   └── multiplayerEngine.js    # Authoritative match loop & per-viewer card sanitization
├── styles/                     # Modular CSS split by UI area
│   ├── theme.css               # Colors, fonts, CSS animation vars, app shell
│   ├── table.css               # Top bar, emerald felt table, action banner, deck
│   ├── players.css             # AI seats, human HUD, role cards, badges, stamps
│   ├── controls.css            # Bottom action dock, RAID button, reaction buttons
│   └── overlays.css            # Target dimmer, modals, flying FX layer, popovers
├── src/
│   ├── main.js                 # App entry point (Solo startup + ?room= invite link)
│   ├── config/                 # Static game definitions & defaults
│   │   ├── roles.js            # Character roles (BARON, SHADOW, MAGICIAN, BANDITS, COUNTESS)
│   │   ├── actions.js          # Action hints, costs, mandatory Raid threshold
│   │   └── settings.js         # Player name, audio, timer, animation speed scales
│   ├── state/
│   │   └── gameState.js        # Match state store, seat rotation & pure helpers
│   ├── network/
│   │   ├── protocol.js         # Shared WebSocket message constants (CLIENT_MSG / SERVER_MSG)
│   │   └── multiplayerClient.js# Browser WebSocket controller & remote prompt rendering
│   ├── audio/
│   │   └── soundEngine.js      # Web Audio API sound synthesizer
│   ├── ai/
│   │   └── aiEngine.js         # AI action, challenge, block & card-choice logic
│   ├── game/
│   │   ├── rules.js            # Pure rule helpers (shared by client Solo & Bun server!)
│   │   ├── spotlightFlow.js    # Solo challenge reveal, termination & Exchange flows
│   │   └── matchController.js  # Solo turn loop & reaction windows
│   └── ui/
│       ├── svgAssets.js        # Inline SVG artwork for cards, avatars, coins & crosshair
│       ├── cardTemplates.js    # Reusable HTML templates for cards & card backs
│       ├── banner.js           # Top-center stationary action banner
│       ├── animations.js       # Flying card/coin FX, turn arrow & countdown ring
│       ├── cardInspector.js    # Enlarged card modal with role switcher
│       ├── lobbyModal.js       # Online Multiplayer Create/Join/Host lobby UI
│       ├── seatRenderer.js     # Renders rotated player pods, badges, emotes & chat
│       ├── actionDock.js       # Action buttons, target picker & Pass/Challenge/Block bar
│       └── modals.js           # Settings, Rules Guide, Match Log & Summary modals
└── tests/                      # Automated tests (`bun test`)
    ├── rules.test.js
    ├── aiEngine.test.js
    └── multiplayer.test.js
```

---

## Common Tasks Cheat Sheet

| If you want to... | Edit this file |
| --- | --- |
| Rename a role or edit rules (applies to Solo + Online) | `src/config/roles.js` |
| Change action costs or Raid threshold | `src/config/actions.js` |
| Edit WebSocket message types or room limits | `src/network/protocol.js` |
| Change room join/reconnect/bot-fill behavior | `server/roomManager.js` |
| Change authoritative online turn resolution | `server/multiplayerEngine.js` |
| Tune AI bluffing or challenge aggressiveness | `src/ai/aiEngine.js` |
| Change lobby UI or invite links | `src/ui/lobbyModal.js` |
| Tweak colors, sizes, or layout | `styles/*.css` |
