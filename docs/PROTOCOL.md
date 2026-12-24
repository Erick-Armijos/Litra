# Protocolo en tiempo real (WebSocket) — Litra

## 1. Endpoint y autenticación

- **URL:** `wss://litra.local/ws/meetings/:meetingId`
  (En desarrollo local sin TLS: `ws://localhost:3001/ws/meetings/:meetingId`.)
- **Autenticación por primer frame (sin tokens en URL):**
  - El cliente abre el socket y envía un mensaje JSON `auth` dentro de los primeros **5 segundos**.
  - Si el token es inválido, expirado o el usuario no tiene permiso sobre el `client_id` de la reunión, el servidor responde `error` (`UNAUTHORIZED` / `FORBIDDEN`) y cierra con código `4401` / `4403`.
  - Así ningún token de sesión queda registrado en access logs de Caddy o Fastify.

## 2. Formato de audio binario (Client -> Server)

Para minimizar latencia, CPU y tamaño de frame, el audio se captura con un `AudioWorklet` en el Offscreen Document de Chrome/Edge y se envía en frames binarios crudos:

- **Frecuencia de muestreo:** `16000 Hz`
- **Resolución:** `16-bit signed integer PCM (little-endian)`
- **Canales:** `1` (mono)
- **Duración por chunk:** `200 ms`–`250 ms` (6,400–8,000 bytes de audio por frame)
- **Cabecera binaria de 1 byte:**
  - Byte `0`: identificador de canal
    - `0x01` = `remote` (audio de la pestaña / voz del cliente)
    - `0x02` = `local` (micrófono opcional del usuario)
  - Bytes `1..N`: muestras PCM 16-bit LE del chunk.

## 3. Contratos JSON tipados

Todos los frames de texto usan `{ "type": string, "ts": number, "payload": object }` y se validan con **Zod** desde `packages/shared`.

### Client -> Server

| `type` | Cuándo se envía | `payload` principal |
|---|---|---|
| `auth` | Inmediatamente al abrir WS | `{ token: string }` |
| `session.start` | Al iniciar captura | `{ clientId, title, platform, sourceLang, targetLang }` |
| `audio.meta` | Si cambia mic/idioma/estado | `{ sampleRate: 16000, micEnabled: boolean, sourceLang?, targetLang? }` |
| `suggestion.request` | Botón manual **"Sugerir respuesta"** | `{ contextText?: string, segmentId?: string }` |
| `suggestion.feedback` | Al elegir, editar o descartar sugerencia | `{ suggestionId, selectedIndex?, editedReply?, rating: 'helpful' \| 'edited' \| 'dismissed' }` |
| `note.add` | Botón **"Guardar acuerdo/nota"** | `{ text: string, segmentId?: string }` |
| `session.end` | Al colgar o detener extensión | `{ reason: 'user_stop' \| 'tab_closed' }` |

Ejemplo `auth`:
```json
{
  "type": "auth",
  "ts": 1735056000000,
  "payload": {
    "token": "ltr_sess_..."
  }
}
```

### Server -> Client

| `type` | Significado | `payload` principal |
|---|---|---|
| `auth.ok` | Sesión validada y reunión lista | `{ meetingId, userId, clientName, glossaryCount }` |
| `transcript.partial` | Hipótesis rápida (se reemplaza en UI) | `{ tempId, channel, startMs, text }` |
| `transcript.final` | Frase consolidada tras fin de utterance | `{ segmentId, channel, speakerLabel, startMs, endMs, text, isQuestion }` |
| `translation.final` | Traducción respetando glosario del cliente | `{ segmentId, translatedText, glossaryHits: string[] }` |
| `suggestion.ready` | 2–3 respuestas sugeridas en ambos idiomas | `{ suggestionId, segmentId?, triggerText, options: [{ en, es, tone }] }` |
| `job.queued` | Confirmación al cerrar reunión | `{ meetingId, jobId, jobType: 'post_meeting' }` |
| `error` | Error recuperable o fatal | `{ code, message, fatal: boolean }` |

Ejemplo `suggestion.ready`:
```json
{
  "type": "suggestion.ready",
  "ts": 1735056004210,
  "payload": {
    "suggestionId": "c1f8...",
    "segmentId": "9a02...",
    "triggerText": "Can we deploy the billing export change before Friday?",
    "options": [
      {
        "en": "We can target staging today and confirm production rollout after QA sign-off.",
        "es": "Podemos subirlo a staging hoy y confirmar salida a producción tras el visto bueno de QA.",
        "tone": "pragmatic"
      },
      {
        "en": "Let me check the pending migration ticket and send you a firm ETA right after this call.",
        "es": "Déjame revisar el ticket de migración pendiente y te envío un ETA firme justo al terminar la llamada.",
        "tone": "cautious"
      }
    ]
  }
}
```

## 4. Presupuesto de latencia objetivo (< 2.0 s)

| Etapa | Componente | Tiempo objetivo |
|---|---|---|
| Captura y envío | `AudioWorklet` + LAN WSS | ~250 ms |
| Detección fin de frase | Silero VAD (GPU 1) | ~300 ms |
| Transcripción | `faster-whisper` streaming (GPU 1) | ~350 ms |
| Contexto RAG híbrido | MySQL `FULLTEXT` + coseno en RAM | ~15 ms |
| Traducción / Sugerencia | LLM local con `vLLM` (GPU 2) | ~400–800 ms |
| **Total fin a fin** | | **~1.3 – 1.7 s** |

> Las transcripciones parciales (`transcript.partial`) pueden mostrarse en < 600 ms para dar sensación inmediata, y las sugerencias de respuesta se disparan de forma asíncrona para no bloquear nunca el subtítulo ni la traducción.

## 5. Persistencia incremental y reconexión

1. **Grabación continua en servidor:** Apenas llegan frames binarios `0x01`/`0x02`, `apps/api` los escribe secuencialmente en archivos WAV/raw locales (`data/audio/<meetingId>/remote.pcm` y `local.pcm`), cerrando/empaquetando a WAV/Opus al finalizar.
2. **Si se cae el Wi-Fi o se recarga la pestaña:**
   - La reunión permanece en estado `live` durante una ventana de gracia (ej. 5 minutos).
   - Al reconectarse al mismo `meetingId`, la extensión vuelve a enviar `auth` y el servidor reanuda el `offset` de audio sin perder lo grabado anteriormente.
3. **Cierre automático por abandono:** Un barrido periódico marca como `processing` las reuniones `live` sin heartbeat por más de 10 minutos para asegurar que el audio siempre pase por post-procesamiento.
4. **Keepalive:** Ping/pong estándar de WebSocket cada **20 segundos**.
