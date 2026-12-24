# Hoja de ruta y modelos locales — Litra

## 1. Fases de implementación (MVP primero)

Cada fase está dividida en hitos pequeños y verificables.

### Fase 1 — Base del monorepo y streaming en vivo (MVP)
- Configurar monorepo TypeScript (`apps/api`, `apps/web`, `apps/extension`, `packages/shared`).
- Levantar `infra/docker-compose.yml` con MySQL 8.4 LTS y migraciones Drizzle (12 tablas).
- Implementar autenticación local (`users`, `sessions`, Argon2), roles y CRUD básico de clientes (`clients`, `client_members`).
- Crear extensión Chrome/Edge MV3 con `chrome.tabCapture`, Offscreen Document (`AudioWorklet` 16 kHz mono PCM), login y panel flotante privado.
- Implementar WebSocket `/ws/meetings/:meetingId` con persistencia incremental de audio y `AI_PROVIDER=mock` + adaptador `local` para STT/traducción.
- **Resultado entregable:** Un usuario inicia sesión, abre una llamada en navegador y ve transcripción + traducción en vivo guardada en MySQL local.

### Fase 2 — Conocimiento del cliente, glosario y sugerencias en vivo
- CRUD de glosario técnico editable por cliente (`glossary_terms`) e inyección en el prompt de traducción.
- Subida e indexación de documentos (`client_documents`: PDF, TXT, MD) en chunks dentro de `knowledge_chunks`.
- Motor RAG híbrido en TypeScript: MySQL `FULLTEXT` + similitud coseno en memoria (`Float32Array`) + RRF.
- Detección automática de preguntas del cliente + botón manual **"Sugerir respuesta"** generando 2–3 opciones bilingües.
- Flujo de feedback (`helpful`, `edited`, `dismissed`) que alimenta `qa_memory`.
- **Resultado entregable:** El copilot responde usando terminología y documentos reales de cada cliente.

### Fase 3 — Post-procesamiento automático y portal completo
- Worker de background sobre `processing_jobs` (`FOR UPDATE SKIP LOCKED`, reintentos y prioridad baja durante llamadas activas).
- Re-transcripción completa en alta calidad + diarización offline (`speaker_label`) al cerrar cada reunión.
- Generación automática de minuta (`summary_md`), decisiones (`decisions_json`), pendientes (`action_items_json`) y términos nuevos candidatos para el glosario.
- Portal web completo: búsqueda global híbrida en reuniones, reproductor de audio sincronizado con segmentos, aprobación de glosario y gestión de `qa_memory`.
- **Resultado entregable:** Memoria viva por cliente que mejora automáticamente después de cada reunión.

### Fase 4 — Endurecimiento LAN y puente de escritorio
- Configuración final de **Caddy** con HTTPS interno (`https://litra.local`) y guía/script de instalación del certificado raíz en las 10 PCs.
- Scripts de respaldo automático diario (`mysqldump` + `data/audio/` + `data/uploads/`) hacia disco secundario o NAS.
- Ajuste de concurrencia en 2 GPUs (carga simultánea realista de 3–6 reuniones en vivo) y métricas internas.
- `apps/desktop-bridge`: capturador ligero Windows WASAPI loopback para llamadas en Teams/Zoom de escritorio.
- Exportador opcional de `qa_memory` verificado a JSONL para fine-tuning LoRA futuro.

## 2. Modelos locales recomendados según VRAM de las 2 GPUs

> **Pendiente de confirmar:** Ajustar esta tabla una vez se conozca el modelo exacto de las 2 GPUs, la VRAM por tarjeta y la RAM total del servidor de \$18k.

| VRAM total (2 GPUs) | GPU 1 (STT + Embeddings + Diarización) | GPU 2 (LLM traducción + sugerencias + minuta) | Concurrencia estimada |
|---|---|---|---|
| **2× 24 GB (48 GB)** | `faster-whisper large-v3-turbo` (FP16) + `bge-m3` + pyannote offline | `Qwen2.5-14B-Instruct` (FP8/AWQ) o `Llama-3.1-8B` / `Hermes-3-8B` vía `vLLM` | 3–5 llamadas simultáneas cómodas |
| **2× 32 GB (64 GB)** | `faster-whisper large-v3-turbo` (FP16) + `bge-m3` + pyannote offline | `Qwen2.5-32B-Instruct` (AWQ/INT4) vía `vLLM` | 4–6 llamadas simultáneas |
| **2× 48 GB (96 GB)** | `faster-whisper large-v3` (FP16) + `bge-m3` + pyannote offline | `Qwen2.5-32B-Instruct` (FP8) o modelo 70B cuantizado vía `vLLM` | 6–10 llamadas simultáneas |

## 3. Riesgos técnicos principales y mitigación

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Bloqueo de `tabCapture` / micrófono en HTTP | La extensión no captura audio en LAN | HTTPS interno con Caddy + certificado raíz local instalado en las 10 PCs |
| Llamadas en Teams/Zoom Desktop | La extensión Chrome no captura audio de app nativa | Empezar en navegador (Meet/Teams Web/Zoom Web) y añadir `apps/desktop-bridge` (WASAPI) en Fase 4 |
| Competencia de GPU durante llamadas activas | Sube la latencia por encima de 2 s | El worker post-reunión pausa o limita jobs pesados cuando hay reuniones `live` |
| Corte de red / cierre accidental de pestaña | Pérdida de audio o transcripción | Grabación incremental en disco en el servidor + ventana de reconexión de 5 min |
| Alucinaciones en sugerencias | Respuestas incorrectas frente al cliente | Prompts estrictos basados solo en `knowledge_chunks` + `qa_memory` del cliente, y tono cauto cuando no hay contexto |
