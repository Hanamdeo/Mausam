# Aether Weather Dashboard (Mausam)

A responsive weather dashboard based on the **Dynamic Agentic Weather Dashboard** Stitch design. On startup it checks for a saved city in local storage, then detects your location via browser geolocation and local device Wi-Fi location (on Windows localhost) with IP and timezone fallbacks, and loads current conditions, hourly forecasts, and a seven-day outlook from Open-Meteo.

## Features

- **Atmospheric Map Layers & Radar**: Interactive Leaflet + canvas overlays for **Thermal** surface temperature & 2°C isotherms, animated **Wind** streamlines & speed vectors, **Precip Radar** (RainViewer observed frames), **Clouds**, and **Pressure** isobars with 48-hour timeline scrubbing and cursor interpolation.
- **Live Telemetry & Forecasts**: Current conditions, feels-like, wind gusts, 3-hour barometer trend, UV & visibility, humidity & dew point spread, and a 3-mode Sky Horizon Accordion (`Times of Day`, `Hourly Forecast`, `7-Day Outlook`).
- **Live Demo QR Code**: Click **Demo QR** in the header to display a scannable QR code for the same-Wi-Fi network URL (`http://<LAN-IP>:<port>`), GitHub Pages, or any custom tunnel URL, with one-click copy and PNG download.

## Run the web app

```sh
npm install
npm start
```

Open [http://localhost:4173](http://localhost:4173) (or the local/network URL printed by `npm start`). Weather, city search, map tiles, and radar require an internet connection. No weather API key is needed. RainViewer's free radar endpoint is intended for personal and educational use; the map displays Esri, OpenStreetMap, Open-Meteo, and RainViewer attribution.

## Start the Stitch MCP server

Set `STITCH_API_KEY` in your shell environment, then run:

```sh
npm run mcp:stitch
```

The server uses the official Google Stitch MCP endpoint through `@google/stitch-sdk` and communicates over stdio. Keep the key in your environment; do not commit it to the project.
