# WhatsApp Pairing Server (Fly.io)

This server handles WhatsApp Web pairing using Baileys. Deploy to Fly.io.

## Deploy Steps

1. **Install Fly CLI:**
   ```bash
   curl -L https://fly.io/install.sh | sh
   ```

2. **Login:**
   ```bash
   fly auth login
   ```

3. **Launch app (first time):**
   ```bash
   cd fly-whatsapp-server
   fly launch
   ```
   - Choose a unique app name
   - Select a region close to you
   - Say "yes" to create a volume for session storage

4. **Create persistent volume (if not done in launch):**
   ```bash
   fly volumes create wa_sessions --size 1 --region iad
   ```

5. **Deploy:**
   ```bash
   fly deploy
   ```

6. **Get your URL:**
   ```bash
   fly status
   ```
   Your URL will be `https://your-app-name.fly.dev`

7. **Add the URL as a secret in Lovable:**
   Set `FLY_SERVER_URL` to `https://your-app-name.fly.dev`

## API Endpoints

| Method | Path | Body | Description |
|--------|------|------|-------------|
| POST | /pair | `{ "phone": "+1234567890" }` | Start pairing, returns `{ pairingCode }` |
| POST | /status | `{ "phone": "+1234567890" }` | Check if connected |
| POST | /disconnect | `{ "phone": "+1234567890" }` | Disconnect session |
| GET | / | — | Health check |
