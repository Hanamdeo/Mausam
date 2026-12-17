# Aether Weather Dashboard (Mausam)

A responsive weather dashboard based on the **Dynamic Agentic Weather Dashboard** Stitch design. On startup it checks for a saved city in local storage, then detects your location via browser geolocation and local device Wi-Fi location (on Windows localhost) with IP and timezone fallbacks, and loads current conditions, hourly forecasts, and a seven-day outlook from Open-Meteo. City search and a location refresh button are also available, and searched cities are saved in local storage. The radar map uses RainViewer tiles with recent observed frames, a time scrubber, and playback controls.

## Run the web app

```sh
npm install
npm start
```

Open [http://localhost:4173](http://localhost:4173) (or the port printed by `npm start`). Weather, city search, map tiles, and radar require an internet connection. No weather API key is needed. RainViewer's free radar endpoint is intended for personal and educational use; the map displays RainViewer and OpenStreetMap attribution.

## Start the Stitch MCP server

Set `STITCH_API_KEY` in your shell environment, then run:

```sh
npm run mcp:stitch
```

The server uses the official Google Stitch MCP endpoint through `@google/stitch-sdk` and communicates over stdio. Keep the key in your environment; do not commit it to the project.
