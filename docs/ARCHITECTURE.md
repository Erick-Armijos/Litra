# Arquitectura del sistema — Litra

## 1. Principios de diseño

1. **100% On-Premise en LAN:** Sin APIs externas, sin nube y sin telemetría de terceros.
2. **Una sola base de datos:** MySQL 8.4 LTS cubre datos relacionales, cola de jobs en segundo plano, búsqueda léxica (`FULLTEXT`) y embeddings (`LONGBLOB`).
3. **Aplicación 100% TypeScript:** Todos los servicios de negocio, portal, extensión y contratos compartidos usan TypeScript 5.x en modo estricto (Node.js 22).
4. **Separación clara entre app y cómputo GPU:** El backend TypeScript habla con motores de inferencia locales vía HTTP/OpenAI-compatible APIs dockerizadas; además soporta `AI_PROVIDER=mock` para desarrollar sin GPUs.
5. **Seguridad y permisos por cliente:** Ningún usuario puede leer reuniones, transcripciones o documentos de clientes donde no esté asignado.

## 2. Stack de aplicación (Monorepo TypeScript)

| Componente | Tecnología | Responsabilidad |
|---|---|---|
| Workspace | npm/pnpm workspaces + Node.js 22 + TypeScript 5.x (strict) | Monorepo unificado con tipos compartidos |
| `apps/api` | Fastify + `@fastify/websocket` + Drizzle ORM (`mysql2`) + Zod + Argon2/JWT | API REST, sesiones WS en vivo, RAG híbrido, persistencia incremental de audio y worker (`processing_jobs`) |
| `apps/web` | React + Vite + TypeScript + Tailwind CSS | Portal LAN para los 10 usuarios: login, clientes, glosarios, docs, historial buscable, audio y revisión Q&A |
| `apps/extension` | Chrome/Edge Manifest V3 + TypeScript + Vite | Captura de audio (`chrome.tabCapture` + Offscreen Document + `AudioWorklet` 16 kHz mono PCM), mic opcional y panel flotante privado |
| `apps/desktop-bridge` | (Opcional, Fase 4) Puente local Windows WASAPI loopback | Captura audio de Teams/Zoom Desktop reutilizando el mismo protocolo WebSocket y panel web |
| `packages/shared` | TypeScript + Zod | Contratos REST/WS, esquemas de validación y tipos de glosario/memoria |

> **Sin Redis en el MVP:** Los jobs asíncronos (post-procesamiento de reuniones, ingesta de PDFs, re-indexación) se gestionan con la tabla `processing_jobs` en MySQL usando bloqueo atómico (`SELECT ... FOR UPDATE SKIP LOCKED` en MySQL 8.4).

## 3. Topología de red LAN y 2 GPUs

```mermaid
flowchart LR
    subgraph LAN["PCs de la oficina (~10 usuarios)"]
        EXT["Extensión Chrome/Edge MV3<br/>(tabCapture + panel flotante)"]
        WEB["Portal Web Litra<br/>(React)"]
        DSK["Desktop Bridge (Fase 4)<br/>WASAPI Loopback"]
    end

    subgraph SRV["Servidor dedicado ($18k) — Docker Compose"]
        CADDY["Caddy Reverse Proxy<br/>HTTPS / WSS interno<br/>https://litra.local"]
        API["apps/api (TypeScript / Fastify)<br/>REST + WebSocket + Worker"]
        DB[("MySQL 8.4 LTS<br/>Relacional + FULLTEXT<br/>+ Embeddings LONGBLOB")]
        DISK[("Disco Local / NAS<br/>Audios y Documentos")]

        subgraph GPU1["GPU 1 — CUDA_VISIBLE_DEVICES=0"]
            STT["Silero VAD + faster-whisper<br/>(STT streaming + offline HD)"]
            EMB["Embeddings locales<br/>(bge-m3 / multilingual)"]
            DIAR["Diarización offline<br/>(solo post-reunión)"]
        end

        subgraph GPU2["GPU 2 — CUDA_VISIBLE_DEVICES=1"]
            LLM["vLLM / Ollama<br/>(API OpenAI-compatible)<br/>Traducción + Sugerencias + Minuta"]
        end
    end

    EXT -->|"WSS / HTTPS"| CADDY
    WEB -->|"HTTPS"| CADDY
    DSK -->|"WSS"| CADDY
    CADDY --> API
    API --> DB
    API --> DISK
    API -->|"HTTP interno"| STT
    API -->|"HTTP interno"| EMB
    API -->|"HTTP interno"| DIAR
    API -->|"HTTP interno"| LLM
```

### Reparto de carga en las 2 GPUs

- **GPU 1 (Oído y memoria):**
  - Procesa VAD (Silero) para descartar silencio y detectar fin de frase.
  - Ejecuta `faster-whisper` en modo streaming para transcripción rápida (< 500 ms por utterance).
  - Mantiene cargado el modelo de embeddings multilingüe para indexar y consultar contexto al instante.
  - En horarios o hilos sin presión de llamadas activas, corre transcripción de alta precisión + diarización (separación de hablantes) en segundo plano.
- **GPU 2 (Cerebro y concurrencia):**
  - Sirve un único LLM local cuantizado mediante `vLLM` (con *continuous batching* para múltiples llamadas simultáneas) u `Ollama`.
  - Atiende traducción en vivo guiada por glosario, detección de preguntas, generación de 2–3 sugerencias de respuesta y síntesis post-reunión.

### Modo Desarrollo vs Modo Producción

`apps/api` define una interfaz `AIProvider` seleccionada por variable de entorno:

- `AI_PROVIDER=mock`: Permite desarrollar y probar login, permisos, WebSocket, extensión, portal y cola de jobs en cualquier laptop sin GPU.
- `AI_PROVIDER=local`: Se conecta a los servicios reales en `infra/docker-compose.gpu.yml` dentro de la PC de 2 GPUs.

## 4. Por qué solo MySQL (búsqueda híbrida sin DB vectorial extra)

Para una oficina de ~10 personas, un cliente típico acumula entre **1,000 y 20,000 fragmentos (`knowledge_chunks`)**. Operar una base de datos vectorial separada añadiría mantenimiento, respaldos y sincronización innecesaria.

**Estrategia híbrida en MySQL 8.4 + TypeScript:**

1. **Filtro duro por permisos y cliente:** Todas las consultas restringen por `client_id` antes de puntuar.
2. **Rama léxica (`FULLTEXT`):** MySQL devuelve el top-K por coincidencia exacta de términos, acrónimos, nombres de módulos o códigos.
3. **Rama semántica (coseno en memoria):** Los vectores `float32` normalizados se almacenan como `LONGBLOB` en `knowledge_chunks` y se cachean en memoria por cliente en `Float32Array`. Un escaneo exacto de 10,000 vectores de 1024 dimensiones en Node.js tarda **< 5 ms**.
4. **Fusión (RRF — Reciprocal Rank Fusion):** Combina el ranking léxico y semántico para entregar el top 5–8 fragmentos más útiles al LLM.
5. **Ruta de evolución:** Si a futuro el volumen supera cientos de miles de chunks por cliente, se puede migrar la columna a tipo `VECTOR` nativo de MySQL 9+ o extraer un índice HNSW sin cambiar los contratos de negocio.

## 5. Ciclo de aprendizaje continuo (Memoria Viva por Cliente)

En lugar de re-entrenar pesos del LLM tras cada llamada (lento y propenso a olvidar información previa), Litra mejora desde el día 1 mediante **RAG + glosario vivo + Q&A validados**:

1. **Etapa A — Antes de la reunión (carga manual):**
   - El equipo sube PDFs, specs técnicas, contratos o notas al espacio del cliente (`client_documents`).
   - El worker extrae texto, divide en chunks, calcula embeddings y los guarda en `knowledge_chunks`.
   - Se carga un glosario semilla (`glossary_terms`) con nombres de productos, pantallas, roles y acrónimos.
2. **Etapa B — Durante la llamada (en vivo):**
   - Cada frase final consulta el glosario activo del cliente para evitar malas traducciones de términos técnicos.
   - Si se detecta pregunta (o el usuario pulsa **"Sugerir respuesta"**), se recupera el contexto híbrido de ese cliente (`knowledge_chunks` + `qa_memory` verificados) y se generan 2–3 respuestas cortas en el idioma del cliente con su traducción abajo.
3. **Etapa C — Después de la reunión (post-procesamiento automático):**
   - Al cerrar la llamada se encola un job `post_meeting` en `processing_jobs` (prioridad baja para no afectar llamadas activas).
   - El worker reprocesa el audio completo con máxima precisión + diarización.
   - El LLM genera: resumen ejecutivo (`summary_md`), decisiones (`decisions_json`), tareas pendientes (`action_items_json`) y **términos nuevos candidatos** para el glosario (`auto_extracted=1, verified=0`).
   - Re-indexa los segmentos en `knowledge_chunks` para que la siguiente llamada ya recuerde lo acordado.
4. **Etapa D — Retroalimentación humana y dataset futuro:**
   - Cuando el usuario marca una sugerencia como útil o la edita, Litra guarda la versión ganadora en `qa_memory` (`verified=1`).
   - Con el tiempo, esas entradas permiten exportar un dataset **JSONL** limpio por si el equipo decide hacer un fine-tuning ligero (**LoRA**) en las 2 GPUs para adoptar el tono exacto de la empresa.

## 6. Red LAN, HTTPS interno y seguridad

- **HTTPS interno obligatorio:** Chrome y Edge bloquean captura de audio/micrófono y conexiones `wss://` hacia hosts LAN que no sean `localhost` si no usan HTTPS.
  - Solución: **Caddy** como proxy reverso en `https://litra.local` (o IP fija LAN) con CA interna (`caddy` local CA o `mkcert`), instalando el certificado raíz una sola vez en las 10 PCs.
- **Autenticación y sesiones:**
  - Contraseñas con `crypto.scrypt` nativo de Node.js 22 (salt aleatorio de 16 bytes, clave derivada de 64 bytes y comparación `timingSafeEqual`, sin dependencias nativas C++ frágiles).
  - Tokens de sesión opacos/hash guardados en la tabla `sessions` (permite revocar acceso al instante si alguien deja el equipo).
  - En WebSockets, la autenticación viaja en el primer frame JSON (`auth`), nunca en la query string, para no filtrar tokens en logs.
- **Respaldos automáticos locales:**
  - Script diario (cron/Task Scheduler) que ejecuta `mysqldump --single-transaction` + sincronización incremental de `data/audio/` y `data/uploads/` hacia un segundo disco o NAS interno con retención rotativa.
