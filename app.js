(() => {
  "use strict";

  // OpenFront moved the lobby feed to this host and worker path.
  // If OpenFront changes the worker number/server again, update this URL.
  const WS_URL = "wss://green.falk3.openfront.io/w17/lobbies?platform=web";
  const RECONNECT_DELAY_MS = 4000;
  const STALE_AFTER_MS = 30000;

  const el = {
    statusDot: document.getElementById("statusDot"),
    statusText: document.getElementById("statusText"),
    lobbyCount: document.getElementById("lobbyCount"),
    frameCount: document.getElementById("frameCount"),
    lastUpdate: document.getElementById("lastUpdate"),
    reconnectButton: document.getElementById("reconnectButton"),
    notice: document.getElementById("notice"),
    lobbyList: document.getElementById("lobbyList"),
    endpoint: document.getElementById("endpoint"),
    debugOutput: document.getElementById("debugOutput"),
  };

  let socket = null;
  let reconnectTimer = null;
  let staleTimer = null;
  let frameCount = 0;
  let manualClose = false;
  let latestLobbyIds = new Set();

  el.endpoint.textContent = WS_URL;
  el.reconnectButton.addEventListener("click", () => connect(true));

  function setStatus(label, mode) {
    el.statusText.textContent = label;
    el.statusDot.className = "dot" + (mode ? ` ${mode}` : "");
  }

  function setNotice(message) {
    el.notice.textContent = message;
  }

  function safeJson(value) {
    try {
      return JSON.stringify(value, (_key, item) => {
        if (typeof item === "bigint") return item.toString();
        if (item instanceof ArrayBuffer) return `[ArrayBuffer ${item.byteLength} bytes]`;
        if (ArrayBuffer.isView(item)) return `[${item.constructor.name} ${item.byteLength} bytes]`;
        return item;
      }, 2);
    } catch (error) {
      return `Could not display message: ${error.message}`;
    }
  }

  function decodeFrame(data) {
    if (typeof data === "string") {
      try { return JSON.parse(data); } catch { return { text: data }; }
    }

    if (data instanceof Blob) {
      return data.arrayBuffer().then(decodeFrame);
    }

    if (data instanceof ArrayBuffer) {
      const decoder = window.OpenFrontWire;
      if (!decoder || typeof decoder.decodeLobbyMessage !== "function") {
        throw new Error("OpenFrontWire decoder did not load. Check the lobby-wire.js script request.");
      }
      return decoder.decodeLobbyMessage(new Uint8Array(data));
    }

    if (ArrayBuffer.isView(data)) {
      const decoder = window.OpenFrontWire;
      if (!decoder || typeof decoder.decodeLobbyMessage !== "function") {
        throw new Error("OpenFrontWire decoder did not load. Check the lobby-wire.js script request.");
      }
      return decoder.decodeLobbyMessage(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }

    return data;
  }

  // Lobby snapshots have changed shape over time. This walks decoded message
  // objects and looks for a `games` map or a `lobbies` array without assuming
  // that every WebSocket frame is a full snapshot.
  function locateLobbyCollection(root) {
    const seen = new Set();
    const queue = [{ value: root, depth: 0 }];

    while (queue.length) {
      const { value, depth } = queue.shift();
      if (!value || typeof value !== "object" || seen.has(value) || depth > 7) continue;
      seen.add(value);

      if (Array.isArray(value.lobbies)) return value.lobbies;
      if (Array.isArray(value.games)) return value.games;

      if (value.games && typeof value.games === "object") {
        const groups = Object.values(value.games).filter(Array.isArray);
        if (groups.length) return groups.flat();
      }

      for (const [key, child] of Object.entries(value)) {
        if (child && typeof child === "object" && !["config", "gameConfig", "settings"].includes(key)) {
          queue.push({ value: child, depth: depth + 1 });
        }
      }
    }
    return null;
  }

  function getGameConfig(game) {
    return game?.gameConfig || game?.cfg || game?.config || {};
  }

  function normalizeLobby(game, index) {
    const cfg = getGameConfig(game);
    const id = game?.gameID ?? game?.gameId ?? game?.id ?? game?.lobbyID ?? `unknown-${index}`;
    const players = Number(game?.numClients ?? game?.players ?? game?.playerCount ?? game?.currentPlayers ?? 0);
    const maxPlayersValue = cfg.maxPlayers ?? game?.maxPlayers ?? game?.maxClients;
    const maxPlayers = Number.isFinite(Number(maxPlayersValue)) ? Number(maxPlayersValue) : null;
    const map = cfg.gameMap ?? cfg.map ?? game?.map ?? game?.mapName ?? "Unknown map";
    const teams = cfg.playerTeams ?? cfg.teams ?? game?.teams;
    const kind = typeof teams === "string" ? teams : (Number(teams) > 1 ? `${teams} teams` : (game?.type || "Lobby"));
    return { id: String(id), players, maxPlayers, map: String(map), kind: String(kind) };
  }

  function renderLobbies(rawLobbies) {
    const lobbies = rawLobbies.map(normalizeLobby);
    latestLobbyIds = new Set(lobbies.map((lobby) => lobby.id));
    el.lobbyCount.textContent = String(lobbies.length);
    el.lobbyList.replaceChildren();

    if (!lobbies.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "The server sent an empty lobby list.";
      el.lobbyList.append(empty);
      return;
    }

    for (const lobby of lobbies) {
      const card = document.createElement("a");
      card.className = "lobby-card";
      card.href = `https://openfront.io/game/${encodeURIComponent(lobby.id)}`;
      card.target = "_blank";
      card.rel = "noopener noreferrer";

      const top = document.createElement("div");
      top.className = "card-top";
      const map = document.createElement("div");
      map.className = "map-name";
      map.textContent = lobby.map;
      const kind = document.createElement("span");
      kind.className = "kind";
      kind.textContent = lobby.kind;
      top.append(map, kind);

      const meta = document.createElement("div");
      meta.className = "card-meta";
      const players = document.createElement("span");
      players.textContent = "Players ";
      const count = document.createElement("strong");
      count.textContent = lobby.maxPlayers === null ? String(lobby.players) : `${lobby.players}/${lobby.maxPlayers}`;
      players.append(count);
      const id = document.createElement("span");
      id.textContent = `ID ${lobby.id}`;
      meta.append(players, id);

      card.append(top, meta);
      el.lobbyList.append(card);
    }
  }

  function handleDecodedMessage(message) {
    frameCount += 1;
    el.frameCount.textContent = String(frameCount);
    el.lastUpdate.textContent = new Date().toLocaleTimeString();
    el.debugOutput.textContent = safeJson(message).slice(0, 12000);

    const collection = locateLobbyCollection(message);
    if (collection) {
      renderLobbies(collection);
      setNotice(`Received live lobby data: ${collection.length} lobby record(s).`);
    } else {
      setNotice("Connected and receiving binary messages, but this frame did not contain a complete lobby list. See Connection diagnostics.");
    }
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    if (manualClose) return;
    reconnectTimer = setTimeout(() => connect(false), RECONNECT_DELAY_MS);
  }

  function connect(manual) {
    if (manual) manualClose = false;
    clearTimeout(reconnectTimer);
    clearTimeout(staleTimer);

    if (socket) {
      try { socket.close(1000, "Reconnecting"); } catch { /* already closed */ }
      socket = null;
    }

    setStatus("Connecting…", "");
    setNotice("Opening the live lobby WebSocket connection…");

    try {
      socket = new WebSocket(WS_URL);
      socket.binaryType = "arraybuffer";
    } catch (error) {
      setStatus("Connection failed", "error");
      setNotice(`Could not create the WebSocket: ${error.message}`);
      scheduleReconnect();
      return;
    }

    socket.addEventListener("open", () => {
      setStatus("Connected", "connected");
      setNotice("WebSocket connected. Waiting for lobby messages…");
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => {
        if (socket && socket.readyState === WebSocket.OPEN) {
          setStatus("Connected · no recent data", "");
          setNotice("The socket is open, but no lobby frame has arrived recently.");
        }
      }, STALE_AFTER_MS);
    });

    socket.addEventListener("message", async (event) => {
      try {
        const decoded = await decodeFrame(event.data);
        handleDecodedMessage(decoded);
        clearTimeout(staleTimer);
        staleTimer = setTimeout(() => {
          if (socket && socket.readyState === WebSocket.OPEN) {
            setStatus("Connected · no recent data", "");
          }
        }, STALE_AFTER_MS);
      } catch (error) {
        frameCount += 1;
        el.frameCount.textContent = String(frameCount);
        el.lastUpdate.textContent = new Date().toLocaleTimeString();
        el.debugOutput.textContent = `${error.message}\n\nReceived frame type: ${Object.prototype.toString.call(event.data)}`;
        setNotice(`A WebSocket frame arrived but could not be decoded: ${error.message}`);
      }
    });

    socket.addEventListener("error", () => {
      setStatus("Socket error", "error");
      setNotice("The WebSocket reported an error. The connection may be blocked or the server may be unavailable.");
    });

    socket.addEventListener("close", (event) => {
      setStatus("Disconnected", "error");
      setNotice(`Connection closed (code ${event.code}${event.reason ? `: ${event.reason}` : ""}). Reconnecting…`);
      scheduleReconnect();
    });
  }

  window.addEventListener("beforeunload", () => {
    manualClose = true;
    clearTimeout(reconnectTimer);
    if (socket) socket.close(1000, "Page closing");
  });

  connect(false);
})();
