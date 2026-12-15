# OpenFront Lobby Feed (GitHub Pages)

This is a **static GitHub Pages website** that opens a browser WebSocket to the OpenFront lobby feed:

```text
wss://green.falk3.openfront.io/w17/lobbies?platform=web
```

It reuses the `lobby-wire.js` decoder from `david-ds2/openfrontlobby` through jsDelivr. The page attempts to display lobby cards from decoded snapshots and includes a diagnostics panel for frames whose shape is not recognized.

## Important: Pages is not a backend

GitHub Pages serves static files. It does not run Node.js, host a persistent WebSocket server, or provide server-side APIs. This project connects to OpenFront **from each visitor's browser**. A true always-running backend would need a server host such as Render or a Cloudflare Worker.

## Create a new GitHub repository

1. On GitHub, create a new **Public** repository named `openfront-lobby-pages` (or another name).
2. Upload the contents of this folder to the repository's root. Make sure `index.html` is at the root, not inside an extra nested folder.
3. Open **Settings → Pages**.
4. Under **Build and deployment**, select **GitHub Actions**.
5. The included workflow at `.github/workflows/pages.yml` will publish the site after the first push. Open the **Actions** tab to check the deployment.
6. Your address will be `https://YOUR-USERNAME.github.io/openfront-lobby-pages/`.

## Files

- `index.html` — page layout and decoder script include.
- `app.js` — WebSocket connection, decoding call, lobby display, reconnect handling.
- `styles.css` — page styling.
- `.github/workflows/pages.yml` — GitHub Pages deployment workflow.

## Changing the OpenFront endpoint

Edit `WS_URL` near the top of `app.js` if OpenFront changes server or worker. The path is important; the host by itself is not the lobby feed.

## Troubleshooting

Open **Connection diagnostics** on the page. It shows the exact URL and the last decoded message. If the connection opens but the page reports that the decoded frame does not contain a lobby collection, the upstream message shape or decoder may have changed; update the decoder/UI parsing rather than switching to the historical-games REST endpoint.
