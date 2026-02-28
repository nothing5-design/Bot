import express from "express";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  makeCacheableSignalKeyStore,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { mkdirSync } from "fs";

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const logger = pino({ level: "warn" });

// Store active sessions: phone -> { socket, connected }
const sessions = new Map();

// ── Pair endpoint ──
// Admin sends phone number, we start Baileys and return pairing code
app.post("/pair", async (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Phone number required" });

  // Clean phone number (remove + and spaces)
  const cleanPhone = phone.replace(/[^0-9]/g, "");

  try {
    // Create auth state directory
    const authDir = `./auth_sessions/${cleanPhone}`;
    mkdirSync(authDir, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(authDir);

    const socket = makeWASocket({
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      printQRInTerminal: false,
      logger,
      browser: ["Lovable Bot", "Chrome", "1.0.0"],
    });

    // Store session
    sessions.set(cleanPhone, { socket, connected: false });

    // Handle connection updates
    socket.ev.on("connection.update", (update) => {
      const { connection, lastDisconnect } = update;
      if (connection === "open") {
        console.log(`✅ ${cleanPhone} connected!`);
        const session = sessions.get(cleanPhone);
        if (session) session.connected = true;
      }
      if (connection === "close") {
        const reason = lastDisconnect?.error?.output?.statusCode;
        console.log(`❌ ${cleanPhone} disconnected. Reason: ${reason}`);
        if (reason !== DisconnectReason.loggedOut) {
          // Don't reconnect automatically, let admin retry
          const session = sessions.get(cleanPhone);
          if (session) session.connected = false;
        }
      }
    });

    // Save credentials on update
    socket.ev.on("creds.update", saveCreds);

    // Request pairing code
    // Wait a moment for connection to initialize
    await new Promise((resolve) => setTimeout(resolve, 3000));

    const pairingCode = await socket.requestPairingCode(cleanPhone);
    console.log(`🔑 Pairing code for ${cleanPhone}: ${pairingCode}`);

    res.json({ pairingCode, phone: cleanPhone });
  } catch (err) {
    console.error(`Error pairing ${cleanPhone}:`, err);
    res.status(500).json({ error: err.message });
  }
});

// ── Status endpoint ──
// Check if a phone number is connected
app.post("/status", (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Phone number required" });

  const cleanPhone = phone.replace(/[^0-9]/g, "");
  const session = sessions.get(cleanPhone);

  res.json({
    phone: cleanPhone,
    connected: session?.connected || false,
    exists: !!session,
  });
});

// ── Disconnect endpoint ──
app.post("/disconnect", async (req, res) => {
  const { phone } = req.body;
  if (!phone) return res.status(400).json({ error: "Phone number required" });

  const cleanPhone = phone.replace(/[^0-9]/g, "");
  const session = sessions.get(cleanPhone);

  if (session?.socket) {
    await session.socket.logout();
    sessions.delete(cleanPhone);
    res.json({ ok: true, message: `${cleanPhone} disconnected` });
  } else {
    res.json({ ok: false, message: "Session not found" });
  }
});

// ── Health check ──
app.get("/", (_req, res) => {
  res.json({
    status: "running",
    sessions: sessions.size,
    connectedSessions: [...sessions.values()].filter((s) => s.connected).length,
  });
});

app.listen(PORT, () => {
  console.log(`🚀 WhatsApp pairing server running on port ${PORT}`);
});
