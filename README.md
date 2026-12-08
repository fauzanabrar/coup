# Coup — Tabletop Card Game (2–5 Players • Open Rooms + Quick Play + Bun Multiplayer)

A 2–5 player browser card game inspired by **Coup**, featuring an **Open Room List** on the landing page, **Quick Play** (joins a random open room or creates a new room with you as Host), **Multiplayer Rooms** (2–5 players with Host AI bot toggles), and **Bun** native WebSocket authoritative multiplayer (`Bun.serve`).

---

## Features

- **Main Menu (`Quick Play`, `Create Room`, `Open Rooms`, `Join with Code` popup)** with live room updates, `?room=CODE` invite link support, and automatic session reconnect.
- **Quick Play**: Joins a random public open room from the unstarted room list; if none are available, creates a new room with you as the Host.
- **Room Lobby Controls**: Hosts can toggle rooms between **Public** (listed in Open Rooms) and **Private** (joinable via code only), add/remove AI bots on empty seats, and any player can move to empty seats before the match starts.
- **Authoritative Bun Server**: Anti-cheat card sanitization per viewer, reconnect tokens, Turn/Reaction/Challenge/Block state machine, and graceful `SIGINT`/`SIGTERM` shutdown.
- **Shared Rules & Presentation**: Single source of truth for rules (`src/game/rules.js`), action banners/logs (`src/game/actionDescriptors.js`), and spotlight views (`src/ui/spotlightViews.js`).
- **Saved User Preferences**: Display name, selectable character profile photo, Sound FX, reaction timer, and Animation Speed (`Normal` default / `Fast`) persisted in `localStorage` (`coup_user_settings_v1`).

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
   - Browse **Open Rooms** on the first page and tap **Join** on any unstarted room.
   - Click **Quick Play** to join a random room from the list, or automatically create a new room as Host when none are open.
   - Click **Create Room** to open a new table as Host, toggle Public/Private visibility, add/remove AI bots directly on empty seats, move between empty seats, and share your room code or `?room=CODE` invite link.

2. **Run automated tests:**
   ```bash
   bun test
   ```

3. **Optional bundle sanity checks (no output files emitted unless `--outdir` is set):**
   ```bash
   bun build src/main.js > /dev/null
   bun build server/index.js --target=bun > /dev/null
   ```

---

## Deploying to Oracle Cloud with Coolify

This project includes a production-ready [Dockerfile](./Dockerfile) compatible with both Oracle Cloud **ARM64 Ampere** and **x86_64** instances:

1. Push this repository to GitHub/GitLab.
2. In **Coolify**, create a new **Application** from your repository:
   - **Build Pack:** `Dockerfile`
   - **Port Exposes:** `3000` (reads `process.env.PORT || 3000` at runtime; `HEALTHCHECK` also tracks `${PORT:-3000}`)
   - **Healthcheck Path:** `/health` (returns JSON `{ ok: true, runtime: "bun", rooms, connectedPlayers }`)
3. Attach your domain with **HTTPS (`https://`)** enabled in Coolify — the browser automatically upgrades WebSockets to `wss://` when served over HTTPS, and server heartbeats prevent idle Traefik/NAT timeouts.
4. Ensure ports `80` and `443` (and SSH if needed) are open in your **Oracle Cloud VCN Security List** and VM firewall.

---

## Project Structure

```text
coup/
├── index.html                  # Page layout, action dock & modal shells
├── package.json                # bun start / dev / test scripts
├── Dockerfile                  # Coolify production container (oven/bun:1-alpine)
├── server/                     # Bun authoritative multiplayer backend
│   ├── index.js                # Bun.serve HTTP static server, /health, /ws & shutdown
│   ├── roomManager.js          # Room CRUD, open room list, Quick Play, reconnects & bots
│   └── multiplayerEngine.js    # Authoritative match loop & per-viewer card sanitization
├── styles/                     # Modular CSS split by UI area
│   ├── theme.css               # Colors, fonts, CSS animation vars, app shell
│   ├── table.css               # Top bar, felt table, action banner, main menu, deck
│   ├── players.css             # Opponent seats, human HUD, role cards, badges, stamps
│   ├── controls.css            # Bottom action dock, RAID button, reaction buttons
│   └── overlays.css            # Target dimmer, modals, flying FX layer, turn arrow
├── src/
│   ├── main.js                 # App entry point (settings sync, UI bindings, ?room= prefill)
│   ├── config/                 # Static game definitions & defaults
│   │   ├── roles.js            # Character roles (BARON, SHADOW, MAGICIAN, BANDITS, COUNTESS)
│   │   ├── actions.js          # Action hints, costs & mandatory Raid threshold (10 coins)
│   │   └── settings.js         # Player name, audio, timer & animation speed (localStorage)
│   ├── state/
│   │   └── gameState.js        # Match state store, seat rotation, delay scaling & log helper
│   ├── network/
│   │   ├── protocol.js         # Shared WebSocket message constants (CLIENT_MSG / SERVER_MSG)
│   │   └── multiplayerClient.js# Browser WebSocket controller & remote prompt rendering
│   ├── audio/
│   │   └── soundEngine.js      # Web Audio API sound synthesizer
│   ├── ai/
│   │   └── aiEngine.js         # AI action, challenge, block & card-choice heuristics
│   ├── game/
│   │   ├── rules.js            # Pure rule helpers (shared by client & server)
│   │   ├── actionDescriptors.js# Shared action/block callouts, banners & logs (Solo + Online)
│   │   ├── spotlightFlow.js    # Solo challenge reveal, termination & Exchange flows
│   │   └── matchController.js  # Solo turn loop & reaction windows
│   └── ui/
│       ├── svgAssets.js        # Inline SVG artwork for cards, avatars, coins & crosshair
│       ├── cardTemplates.js    # Reusable HTML templates for cards & card backs
│       ├── spotlightViews.js   # Shared Challenge, Terminate & Exchange HTML templates
│       ├── banner.js           # Top-center stationary action banner
│       ├── animations.js       # Flying card/coin FX, turn arrow & countdown ring
│       ├── cardInspector.js    # Enlarged card modal with role switcher
│       ├── mainMenu.js         # Main Menu (Open Rooms, Quick Play, Create Room, Join with Code popup)
│       ├── lobbyModal.js       # On-board room lobby & in-match Room Info sheet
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
| Rename a role or adjust deck copy count (Solo + Online) | `src/config/roles.js` |
| Change action costs or mandatory Raid threshold | `src/config/actions.js` |
| Edit action/block banner text & logs (Solo + Online) | `src/game/actionDescriptors.js` |
| Edit Challenge, Terminate, or Exchange card-picker UI | `src/ui/spotlightViews.js` |
| Change animation timing defaults or `localStorage` keys | `src/config/settings.js` |
| Edit WebSocket message types or room limits | `src/network/protocol.js` |
| Change Quick Play, room list, join, or bot-fill logic | `server/roomManager.js` |
| Change authoritative online match resolution | `server/multiplayerEngine.js` |
| Tune AI bluffing or challenge heuristics | `src/ai/aiEngine.js` |
| Edit Main Menu or on-board lobby controls | `src/ui/mainMenu.js`, `src/ui/lobbyModal.js` |
| Tweak colors, sizes, or CSS layout | `styles/*.css` |
