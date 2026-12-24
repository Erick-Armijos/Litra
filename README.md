# Litra

**Litra** es un sistema **100% local (on-premise en red LAN)** de **Live Translator & Meeting Copilot** diseñado para un equipo de ~10 personas en oficina, aprovechando un servidor dedicado con **2 GPUs** para ofrecer transcripción en vivo, traducción con glosario técnico, sugerencias de respuesta contextuales y memoria continua por cliente — con **cero APIs externas y cero fuga de datos**.

## Objetivos principales

- **Privacidad total en LAN:** Audio, documentos, transcripciones, embeddings y modelos corren dentro de la red de la oficina.
- **Multiusuario con permisos por cliente:** ~10 cuentas individuales con control de acceso por cliente/proyecto.
- **Tiempo real (< 2 s de latencia):** Captura de audio desde extensión Chrome/Edge (y puente de escritorio opcional en fases posteriores) con subtítulos traducidos y 2–3 respuestas sugeridas en vivo.
- **Memoria Viva por cliente:** Cada reunión alimenta automáticamente el glosario, el resumen, las decisiones, las tareas y el banco de Q&A validados para mejorar las llamadas futuras.
- **Stack 100% TypeScript + MySQL:** Un solo monorepo en TypeScript estrictamente tipado y una única base de datos local **MySQL 8.4 LTS** (incluyendo búsqueda híbrida `FULLTEXT` + similitud coseno en memoria por cliente).

## Documentación del diseño

- [Arquitectura del sistema](docs/ARCHITECTURE.md) — Monorepo TypeScript, topología de 2 GPUs, búsqueda híbrida en MySQL, aprendizaje continuo y red LAN con HTTPS interno.
- [Esquema de base de datos (MySQL 8.4)](docs/DATABASE.md) — Diagrama ER, DDL completo de las 12 tablas, índices y flujo de migraciones con Drizzle ORM.
- [Protocolo en tiempo real (WebSocket)](docs/PROTOCOL.md) — Formato de audio PCM, contratos JSON tipados, presupuesto de latencia (< 2 s) y garantías de persistencia/reconexión.
- [Hoja de ruta y modelos por VRAM](docs/ROADMAP.md) — Plan por fases (MVP primero) y recomendación de modelos locales según VRAM de las 2 GPUs.

## Estructura planificada del monorepo

```text
Litra/
├── apps/
│   ├── api/              # Fastify + WebSocket + Drizzle ORM (MySQL) + worker de background
│   ├── web/              # Portal interno React + Vite + Tailwind (cuentas, clientes, reuniones)
│   ├── extension/        # Extensión Chrome/Edge MV3 (tabCapture, Offscreen AudioWorklet, panel)
│   └── desktop-bridge/   # (Opcional, Fase 4) Puente WASAPI loopback para Teams/Zoom Desktop
├── packages/
│   └── shared/           # Tipos TypeScript, esquemas Zod y contratos de eventos WS
├── infra/
│   ├── docker-compose.yml        # Modo desarrollo ligero (MySQL + API mock/local)
│   ├── docker-compose.gpu.yml    # Modo producción en servidor de 2 GPUs (inference + Caddy)
│   ├── caddy/                    # Configuración reverse proxy HTTPS interno (litra.local)
│   └── scripts/                  # Scripts de respaldo diario (mysqldump + audios)
├── docs/                 # Diseño técnico del sistema
└── data/                 # Volúmenes locales ignorados por Git (audio, uploads, mysql, models)
```

## Estado actual

- **Fase 0 (actual):** Diseño de arquitectura, esquema MySQL, protocolo WebSocket y roadmap listos para revisión.
- **Siguiente paso:** Aprobación del diseño y scaffolding inicial de la Fase 1.
