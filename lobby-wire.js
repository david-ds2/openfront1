
// Independent browser decoder for OpenFront's public lobby WebSocket.
//
// This implementation is derived from OpenFrontIO's published wire schema
// and zbin format, not from any third-party lobby-browser repository.
// Official references (schema field order is the binary contract):
//   https://github.com/openfrontio/OpenFrontIO/blob/main/packages/shared/src/ZbinWire.ts
//   https://github.com/openfrontio/OpenFrontIO/blob/main/packages/shared/src/WireSchemas.ts
//   https://github.com/openfrontio/OpenFrontIO/blob/main/packages/engine-api/src/Schemas.ts
//   https://github.com/openfrontio/OpenFrontIO/blob/main/packages/engine-api/src/game/Maps.gen.ts
//   https://github.com/openfrontio/OpenFrontIO/blob/main/packages/zbin/README.md
//
// The current public socket sends a zbin discriminated union:
//   0 = { type: "full", serverTime, games, gitCommit?, active? }
//   1 = { type: "counts", serverTime, counts }
// No JSON fallback, version byte, or dictionary context is used by this socket.
// Keep the descriptors below synchronized with the official schemas: zbin is
// positional, so a schema change can shift every field after the changed one.
//
// Exposes window.OpenFrontWire.decodeLobbyMessage(Uint8Array) and GAME_MAP,
// matching the interface consumed by this project's app.js.
(function (global) {
  "use strict";

  // --- Enum tables (declaration order = wire ordinal) -----------------------

  // packages/engine-api/src/game/Maps.gen.ts — GameMapType
  const GAME_MAP = [
    "Achiran", "Aegean", "Africa", "Alps", "Amazon River", "Antarctica",
    "ArchipelagoSea", "Arctic", "Asia", "Australia", "Bab el-Mandeb Strait",
    "Baikal", "Baikal Nuke Wars", "Baja California", "Balkans", "Balkhash",
    "Baltics", "Benelux", "Bering Sea", "Bering Strait", "Between Two Seas",
    "Black Sea", "Bosphorus Straits", "Brahmaputra", "Brain Rot", "Branching Paths",
    "Britannia", "Britannia Classic", "Canada", "Canary Islands", "Cape Cod",
    "Cape Of Good Hope", "Caribbean", "Caspian Sea", "Caucasus", "Central America",
    "Channel Islands", "China", "Chopping Block", "Clearwater Lakes", "Conakry",
    "Crimea", "Danish Straits", "Deglaciated Antarctica", "Didier", "Didier France",
    "Dyslexdria", "East Asia", "Europe", "Europe Classic", "Falkland Islands",
    "Faroe Islands", "Finger Lakes", "Four Islands", "France", "Gateway to the Atlantic",
    "Germany", "Giant World Map", "Great Lakes", "Gulf Of Guinea", "Gulf Of Mexico",
    "Gulf of St. Lawrence", "Halkidiki", "Hawaii", "Hecate Strait", "Hong Kong",
    "Horn Of Africa", "Iceland", "Indian Subcontinent", "Irish Sea", "Italia",
    "Japan", "Juan De Fuca Strait", "Korea", "Labyrinth", "Las Vegas Strip",
    "Lemnos", "Levant", "Lisbon", "London", "Los Angeles", "Luna", "Madagascar",
    "Manicouagan", "Mare Nostrum", "Mars", "Mena", "Mexico", "Middle East",
    "MilkyWay", "Mississippi River", "Montreal", "More Than Luck", "New York City",
    "New Zealand", "Nile Delta", "North America", "Northwest Passage", "Oceania",
    "Ommatrypta", "Onion", "Ottoman Empire", "Pangaea", "Paris", "Passage", "Pluto",
    "Pulicat Lake", "Qing China", "Rio de Janeiro", "Russia", "San Francisco",
    "Scandinavia", "Sierpinski", "Sol", "South America", "SoutheastAsia",
    "Strait of Gibraltar", "Strait of Hormuz", "Strait Of Malacca", "Surrounded",
    "Svalmel", "Taiwan Strait", "The Box", "Tierra Del Fuego", "Titan", "Tongass",
    "Tourney 2 Teams", "Tourney 3 Teams", "Tourney 4 Teams", "Tourney 8 Teams",
    "Traders Dream", "Turkiye", "Tutorial", "Two Lakes", "Ukraine", "United States",
    "Vancouver Island", "Venice", "Vietnam", "Warship Warship", "White Sea", "World",
    "World 10000", "World 4000", "World Inverted", "Yangtze River", "Yellow Sea",
    "Yenisei", "Zealandia", "Custom",
  ];

  // packages/engine-api/src/game/GameTypes.ts
  const DIFFICULTY = ["Easy", "Medium", "Hard", "Impossible"];
  const GAME_TYPE = ["Singleplayer", "Public", "Private"];
  const GAME_MODE = ["Free For All", "Team"];
  const RANKED_TYPE = ["1v1", "2v2", "ffa", "clanwars"];
  const GAME_MAP_SIZE = ["Compact", "Normal"];
  const UNIT_TYPE = [
    "Transport", "Warship", "Shell", "SAMMissile", "Port", "Atom Bomb",
    "Hydrogen Bomb", "Trade Ship", "Missile Silo", "Defense Post",
    "SAM Launcher", "City", "MIRV", "MIRV Warhead", "Train", "Factory",
  ];

  // packages/engine-api/src/Schemas.ts
  const PUBLIC_GAME_TYPE = ["ffa", "team", "special", "hosted"];
  const LOBBY_ACCENT = ["gold", "blue", "green", "red"];
  const DOOMSDAY_SPEED = ["slow", "normal", "fast", "veryfast"];
  const NATIONS_PRESET = ["default", "disabled"];

  // --- Byte reader -----------------------------------------------------------

  const textDecoder = new TextDecoder("utf-8", { fatal: true });
  const MAX_SAFE = Number.MAX_SAFE_INTEGER;

  class ZbinDecodeError extends Error {
    constructor(message) {
      super(message);
      this.name = "ZbinDecodeError";
    }
  }

  class Reader {
    constructor(buf) {
      this.buf = buf;
      this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      this.pos = 0;
    }
    get remaining() {
      return this.buf.length - this.pos;
    }
    need(n) {
      if (this.pos + n > this.buf.length) {
        throw new ZbinDecodeError("unexpected end of input");
      }
    }
    u8() {
      this.need(1);
      return this.buf[this.pos++];
    }
    uint() {
      let result = 0;
      let mult = 1;
      for (;;) {
        const b = this.u8();
        result += (b & 0x7f) * mult;
        if ((b & 0x80) === 0) break;
        mult *= 0x80;
        if (mult > MAX_SAFE) throw new ZbinDecodeError("varint too large");
      }
      if (result > MAX_SAFE) throw new ZbinDecodeError("varint too large");
      return result;
    }
    f64() {
      this.need(8);
      const v = this.view.getFloat64(this.pos, true);
      this.pos += 8;
      return v;
    }
    str() {
      const len = this.uint();
      this.need(len);
      try {
        return textDecoder.decode(this.buf.subarray(this.pos, this.pos + len));
      } finally {
        this.pos += len;
      }
    }
    count(path) {
      const n = this.uint();
      // Every element here costs at least one byte, so a count past the
      // remaining input is corrupt — refuse before allocating.
      if (n > this.remaining) {
        throw new ZbinDecodeError(`${path}: implausible count ${n}`);
      }
      return n;
    }
    expectEnd() {
      if (this.remaining !== 0) {
        throw new ZbinDecodeError(`${this.remaining} trailing byte(s)`);
      }
    }
  }

  // --- Mini schema interpreter (mirrors zbin's derived codecs) ---------------

  // Field: { key, type, opt, nul }. Types:
  //   "uint" | "f64" | "str" | "bool"
  //   { enum: [...] } | { const: value } | { obj: fields }
  //   { arr: type } | { recordEnum: [keys], val: type } | { recordStr: type }
  //   { union: [types] }
  const f = (key, type, mods) => ({
    key,
    type,
    opt: !!(mods && mods.opt),
    nul: !!(mods && mods.nul),
  });

  function decodeEnum(r, values, path) {
    const idx = r.uint();
    // Tolerated (unlike the game client): a newly shipped map or unit only
    // makes this ordinal unknown, and the dashboard can still render the rest.
    return idx < values.length ? values[idx] : `unknown#${idx}`;
  }

  function decodeValue(r, type, path) {
    if (type === "uint") return r.uint();
    if (type === "f64") return r.f64();
    if (type === "str") return r.str();
    if (type === "bool") {
      const b = r.u8();
      if (b > 1) throw new ZbinDecodeError(`${path}: invalid boolean ${b}`);
      return b === 1;
    }
    if (type.enum) return decodeEnum(r, type.enum, path);
    if ("const" in type) return type.const;
    if (type.obj) return decodeObject(r, type.obj, path);
    if (type.arr) {
      const n = r.count(path);
      const out = [];
      for (let i = 0; i < n; i++) out.push(decodeValue(r, type.arr, path + "[]"));
      return out;
    }
    if (type.recordEnum) {
      const n = r.count(path);
      const out = {};
      for (let i = 0; i < n; i++) {
        const k = decodeEnum(r, type.recordEnum, path + "{key}");
        out[k] = decodeValue(r, type.val, path + "{}");
      }
      return out;
    }
    if (type.recordStr) {
      const n = r.count(path);
      const out = {};
      for (let i = 0; i < n; i++) {
        const k = r.str();
        if (k === "__proto__") {
          throw new ZbinDecodeError(`${path}: forbidden key __proto__`);
        }
        out[k] = decodeValue(r, type.recordStr, path + "{}");
      }
      return out;
    }
    if (type.union) {
      const idx = r.uint();
      if (idx >= type.union.length) {
        throw new ZbinDecodeError(`${path}: union tag ${idx} out of range`);
      }
      return decodeValue(r, type.union[idx], `${path}|${idx}`);
    }
    throw new ZbinDecodeError(`${path}: bad type descriptor`);
  }

  // Mirrors the official zbin object codec: field bits are allocated in
  // declaration order (presence, null, bool-value); header is LSB-first.
  function planObject(fields) {
    let bits = 0;
    const plans = fields.map((field) => {
      const isBool = field.type === "bool";
      const isConst = typeof field.type === "object" && "const" in field.type;
      return {
        field,
        isBool,
        isConst,
        presenceBit: field.opt ? bits++ : -1,
        nullBit: field.nul ? bits++ : -1,
        valueBit: isBool ? bits++ : -1,
      };
    });
    return { plans, headerBytes: Math.ceil(bits / 8) };
  }

  function decodeObject(r, objSpec, path) {
    const { plans, headerBytes } = objSpec._plan || (objSpec._plan = planObject(objSpec.fields));
    r.need(headerBytes);
    const header = r.buf.subarray(r.pos, r.pos + headerBytes);
    r.pos += headerBytes;
    const bit = (i) => (header[i >> 3] & (1 << (i & 7))) !== 0;

    const out = {};
    for (const p of plans) {
      const field = p.field;
      if (p.presenceBit >= 0 && !bit(p.presenceBit)) continue;
      if (p.nullBit >= 0 && bit(p.nullBit)) {
        out[field.key] = null;
        continue;
      }
      if (p.isBool) {
        out[field.key] = bit(p.valueBit);
      } else if (p.isConst) {
        out[field.key] = field.type.const;
      } else {
        out[field.key] = decodeValue(r, field.type, `${path}.${field.key}`);
      }
    }
    return out;
  }

  const obj = (fields) => ({ obj: { fields } });

  // --- Schemas (field order = official Zod schema declaration order) --------

  const DoomsdayClockConfig = obj([
    f("enabled", "bool", { opt: true }),
    f("speed", { enum: DOOMSDAY_SPEED }, { opt: true }),
  ]);

  const OvertimeConfig = obj([
    f("enabled", "bool", { opt: true }),
    f("startMinutes", "uint", { opt: true }),
  ]);

  const PublicGameModifiers = obj([
    f("isCompact", "bool", { opt: true }),
    f("isRandomSpawn", "bool", { opt: true }),
    f("isCrowded", "bool", { opt: true }),
    f("isHardNations", "bool", { opt: true }),
    f("startingGold", "uint", { opt: true }),
    f("goldMultiplier", "f64", { opt: true }),
    f("isAlliancesDisabled", "bool", { opt: true }),
    f("isPortsDisabled", "bool", { opt: true }),
    f("isNukesDisabled", "bool", { opt: true }),
    f("isSAMsDisabled", "bool", { opt: true }),
    f("isPeaceTime", "bool", { opt: true }),
    f("isWaterNukes", "bool", { opt: true }),
    f("isDoomsdayClock", "bool", { opt: true }),
  ]);

  const HostCheats = obj([
    f("infiniteGold", "bool", { opt: true }),
    f("infiniteTroops", "bool", { opt: true }),
    f("goldMultiplier", "f64", { opt: true, nul: true }),
    f("startingGold", "uint", { opt: true, nul: true }),
  ]);

  const GameConfig = obj([
    f("gameMap", { enum: GAME_MAP }),
    f("difficulty", { enum: DIFFICULTY }),
    f("donateGold", "bool"),
    f("donateTroops", "bool"),
    f("gameType", { enum: GAME_TYPE }),
    f("gameMode", { enum: GAME_MODE }),
    f("rankedType", { enum: RANKED_TYPE }, { opt: true }),
    f("gameMapSize", { enum: GAME_MAP_SIZE }),
    f("doomsdayClock", DoomsdayClockConfig, { opt: true }),
    f("overtime", OvertimeConfig, { opt: true }),
    f("publicGameModifiers", PublicGameModifiers, { opt: true }),
    f("nations", { union: ["uint", { enum: NATIONS_PRESET }] }),
    f("bots", "uint"),
    f("infiniteGold", "bool"),
    f("infiniteTroops", "bool"),
    f("instantBuild", "bool"),
    f("disableNavMesh", "bool", { opt: true }),
    f("disableAlliances", "bool", { opt: true, nul: true }),
    f("disableClanTags", "bool", { opt: true }),
    f("liveStatsEnabled", "bool", { opt: true }),
    f("anonymizeNames", "bool", { opt: true }),
    f("nameReveals", { arr: "str" }, { opt: true }),
    f("nameRevealPublicIds", { arr: "str" }, { opt: true }),
    f("waterNukes", "bool", { opt: true, nul: true }),
    f("randomSpawn", "bool"),
    f("tutorial", "bool", { opt: true }),
    f("maxPlayers", "uint", { opt: true }),
    f("allowedPublicIds", { arr: "str" }, { opt: true }),
    f("trusted", "bool", { opt: true }),
    f("maxTimerValue", "uint", { opt: true, nul: true }),
    f("winThresholdTenths", "uint", { opt: true, nul: true }),
    f("customAllianceDuration", "uint", { opt: true, nul: true }),
    f("startDelay", "uint", { opt: true, nul: true }),
    f("spawnImmunityDuration", "uint", { opt: true, nul: true }),
    f("disabledUnits", { arr: { enum: UNIT_TYPE } }, { opt: true }),
    // TeamCountConfig: uint | "Duos" | "Trios" | "Quads" | "Humans Vs Nations"
    f(
      "playerTeams",
      {
        union: [
          "uint",
          { const: "Duos" },
          { const: "Trios" },
          { const: "Quads" },
          { const: "Humans Vs Nations" },
        ],
      },
      { opt: true },
    ),
    f("goldMultiplier", "f64", { opt: true, nul: true }),
    f("startingGold", "uint", { opt: true, nul: true }),
    f("hostCheats", HostCheats, { opt: true }),
    f("crowdControl", "bool", { opt: true }),
    f("pool", obj([
      f("id", "str"),
      f("siblings", { arr: "str" }),
    ]), { opt: true }),
    f("customMap", obj([
      f("id", "str"),
      f("version", "uint"),
      f("hash", "str"),
    ]), { opt: true }),
    f("matchmade", "bool", { opt: true }),
  ]);

  const PublicGameInfo = obj([
    f("gameID", "str"),
    f("numClients", "uint"),
    f("startsAt", "uint", { opt: true }),
    f("gameConfig", GameConfig, { opt: true }),
    f("publicGameType", { enum: PUBLIC_GAME_TYPE }),
    f("label", "str", { opt: true }),
    f("accent", { enum: LOBBY_ACCENT }, { opt: true }),
    f("featured", "bool", { opt: true }),
    f("autoStartAt", "uint", { opt: true }),
    f("custom", "bool", { opt: true }),
    f("boosted", "bool", { opt: true }),
    f("scenario", obj([
      f("id", "str"),
      f("version", "uint"),
      f("hash", "str"),
    ]), { opt: true }),
  ]);

  const PublicLobbyFull = obj([
    f("type", { const: "full" }),
    f("serverTime", "uint"),
    f("games", { recordEnum: PUBLIC_GAME_TYPE, val: { arr: PublicGameInfo } }),
    f("gitCommit", "str", { opt: true }),
    f("active", "bool", { opt: true }),
  ]);

  const PublicLobbyCounts = obj([
    f("type", { const: "counts" }),
    f("serverTime", "uint"),
    f("counts", { recordStr: "uint" }),
  ]);

  const LOBBY_VARIANTS = [PublicLobbyFull, PublicLobbyCounts];

  function decodeLobbyMessage(bytes) {
    const r = new Reader(
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
    );
    const tag = r.uint();
    if (tag >= LOBBY_VARIANTS.length) {
      throw new ZbinDecodeError(`lobby message tag ${tag} out of range`);
    }
    const msg = decodeValue(r, LOBBY_VARIANTS[tag], "$");
    r.expectEnd();
    return msg;
  }

  // GAME_MAP is exposed for the map filter dropdown; values are in the same
  // ordinal order as the official GameMapType enum, with Custom appended by
  // GameConfigSchema through its { ...GameMapType, Custom } enum.
  const api = { decodeLobbyMessage, ZbinDecodeError, GAME_MAP };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.OpenFrontWire = api;
})(typeof window !== "undefined" ? window : globalThis);
