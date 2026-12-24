# Litra

**Litra** es un sistema **100% local (on-premise en red LAN)** de **Live Translator & Meeting Copilot** diseñado para un equipo de ~10 personas en oficina, aprovechando un servidor dedicado con **2 GPUs** para ofrecer transcripción en vivo, traducción con glosario técnico, sugerencias de respuesta contextuales y memoria continua por cliente — con **cero APIs externas y cero fuga de datos**.

## Documentación técnica

- [Arquitectura del sistema](docs/ARCHITECTURE.md)
- [Esquema de base de datos (MySQL 8.4)](docs/DATABASE.md)
- [Protocolo en tiempo real (WebSocket)](docs/PROTOCOL.md)
- [Hoja de ruta y modelos por VRAM](docs/ROADMAP.md)

## Estructura del monorepo

```text
Litra/
├── packages/
│   └── shared/           # Contratos Zod, eventos WS, framing PCM binario y utilidades vectoriales/RRF
├── apps/
│   ├── api/              # Fastify + WebSocket + Drizzle ORM (MySQL) + RAG híbrido + worker de background
│   ├── web/              # Portal interno React + Vite + Tailwind (cuentas, clientes, reuniones, Q&A)
│   ├── extension/        # Extensión Chrome/Edge MV3 (tabCapture, AudioWorklet 16kHz PCM, side panel)
│   └── desktop-bridge/   # Puente CLI/stream para audio loopback en Windows (Teams/Zoom Desktop)
├── infra/
│   ├── Dockerfile.api
│   ├── Dockerfile.web
│   ├── docker-compose.yml        # Desarrollo local (MySQL + API + Web)
│   ├── docker-compose.gpu.yml    # Producción en servidor de 2 GPUs + Caddy HTTPS interno
│   ├── caddy/Caddyfile           # Proxy reverso https://litra.local
│   └── scripts/                  # Respaldos diarios (backup.ps1 / backup.sh)
└── docs/
```

## Desarrollo local y pruebas

```powershell
# 1. Instalar dependencias
npm install

# 2. Typecheck + build de todos los workspaces
npm run typecheck
npm run build

# 3. Ejecutar suite completa de pruebas (incluye MySQL 8.0 efímero real + WebSockets E2E)
npm test
```

> **Nota:** Las pruebas de integración/E2E de `@litra/api` levantan automáticamente una instancia temporal aislada de `mysqld.exe` (sin tocar tu servicio local en el puerto 3306).

## Cargar la extensión Chrome/Edge (MV3)

1. Ejecuta `npm run build` (genera `apps/extension/dist/`).
2. Abre `chrome://extensions` o `edge://extensions` y activa **Modo desarrollador**.
3. Pulsa **Cargar descomprimida** y selecciona `apps/extension/dist`.

## Puente de escritorio (Teams / Zoom Desktop en Windows)

Pipea audio loopback 16 kHz mono `s16le` (por ejemplo con FFmpeg WASAPI / Virtual Audio Cable):

```powershell
$env:LITRA_WS_URL = "wss://litra.local/ws/meetings/<MEETING_ID>"
$env:LITRA_TOKEN = "<TU_TOKEN_DE_SESION>"
ffmpeg -f dshow -i audio="CABLE Output (VB-Audio Virtual Cable)" -ac 1 -ar 16000 -f s16le pipe:1 | node apps/desktop-bridge/dist/cli.js
```

## Despliegue en el servidor LAN de 2 GPUs

1. Copia `.env.example` a `.env` y ajusta `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD`, `LITRA_DOMAIN` y los modelos según la VRAM de tus 2 GPUs (ver `docs/ROADMAP.md`).
2. Levanta el stack completo con Docker Compose:

```bash
docker compose -f infra/docker-compose.gpu.yml up -d --build
```

3. Instala el certificado raíz interno generado por Caddy en las PCs de la oficina para habilitar `https://litra.local` (necesario para captura de audio y `wss://` en Chrome/Edge).
4. Programa `infra/scripts/backup.ps1` (Windows Task Scheduler) o `infra/scripts/backup.sh` (cron) diariamente.
