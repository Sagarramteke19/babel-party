# Babel Party (AirConsole-style, free) — v2

Includes:
- Lobby controls on the big screen (**max players**, **round timer**)
- **Start** button (hosted on the screen)
- **Rematch** button
- Phone controller: **tap-anywhere to drop**
- Phone feedback: **sound + vibration** on turns

## Run locally
```bash
npm i
npm start
```

Open:
- Screen: http://localhost:8080/screen
- Controller: http://localhost:8080/controller

## Gameplay
- Tap DROP on your turn
- Perfect placement triggers a random chaos power-up on another player:
  - shrinkNext, windNext, freezeNext, doubleDropNext, speedUpNext

## Notes
- QR code uses `qrcodejs` from a CDN in `public/screen.html`.
