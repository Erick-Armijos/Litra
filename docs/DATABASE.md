# Esquema de base de datos — Litra (MySQL 8.4 LTS)

- **Motor:** MySQL 8.4 LTS (`InnoDB`)
- **Charset / Collation:** `utf8mb4` / `utf8mb4_0900_ai_ci`
- **ORM y migraciones:** Drizzle ORM (`mysql2`) + `drizzle-kit` (esquema tipado en `apps/api/src/db/schema.ts`, migraciones SQL versionadas en `apps/api/drizzle/`).
- **IDs:** `CHAR(36)` (UUID v4/v7 generados por la aplicación) para evitar enumeración secuencial y facilitar referencias entre audios, chunks y clientes.
- **Total de tablas:** 12

## Diagrama ER

```mermaid
erDiagram
    users ||--o{ sessions : has
    users ||--o{ client_members : joins
    clients ||--o{ client_members : has
    clients ||--o{ glossary_terms : defines
    clients ||--o{ client_documents : stores
    clients ||--o{ meetings : hosts
    clients ||--o{ qa_memory : remembers
    clients ||--o{ knowledge_chunks : indexes

    meetings ||--o{ meeting_segments : contains
    meetings ||--o{ suggested_replies : generates
    meeting_segments ||--o{ suggested_replies : triggers
    meetings ||--o{ qa_memory : sources

    users {
        char36 id PK
        varchar email UK
        varchar name
        varchar role
        boolean is_active
    }
    clients {
        char36 id PK
        varchar name
        varchar slug UK
        varchar default_source_lang
        varchar default_target_lang
    }
    meetings {
        char36 id PK
        char36 client_id FK
        char36 created_by FK
        varchar status
        datetime started_at
    }
    meeting_segments {
        char36 id PK
        char36 meeting_id FK
        varchar speaker_label
        int start_ms
        boolean is_question
    }
    knowledge_chunks {
        char36 id PK
        char36 client_id FK
        varchar source_type
        char36 source_id
        longblob embedding_blob
    }
```

## DDL completo (referencia)

```sql
CREATE DATABASE IF NOT EXISTS litra
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE litra;

-- 1. Usuarios del equipo (~10 cuentas)
CREATE TABLE users (
  id CHAR(36) NOT NULL,
  email VARCHAR(190) NOT NULL,
  name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'member') NOT NULL DEFAULT 'member',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. Sesiones activas (tokens revocables)
CREATE TABLE sessions (
  id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_token_hash (token_hash),
  KEY idx_sessions_user_id (user_id),
  KEY idx_sessions_expires_at (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. Clientes / Proyectos
CREATE TABLE clients (
  id CHAR(36) NOT NULL,
  name VARCHAR(160) NOT NULL,
  slug VARCHAR(160) NOT NULL,
  default_source_lang VARCHAR(10) NOT NULL DEFAULT 'en',
  default_target_lang VARCHAR(10) NOT NULL DEFAULT 'es',
  tone_profile TEXT NULL,
  summary_memory MEDIUMTEXT NULL,
  created_by CHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_clients_slug (slug),
  KEY idx_clients_created_by (created_by),
  CONSTRAINT fk_clients_created_by FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. Miembros y permisos por cliente
CREATE TABLE client_members (
  client_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  permission ENUM('owner', 'editor', 'viewer') NOT NULL DEFAULT 'editor',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (client_id, user_id),
  KEY idx_client_members_user_id (user_id),
  CONSTRAINT fk_client_members_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_client_members_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. Glosario técnico vivo por cliente
CREATE TABLE glossary_terms (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NOT NULL,
  source_term VARCHAR(160) NOT NULL,
  target_term VARCHAR(160) NOT NULL,
  context_note VARCHAR(500) NULL,
  auto_extracted BOOLEAN NOT NULL DEFAULT FALSE,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_by CHAR(36) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_glossary_client_source (client_id, source_term),
  KEY idx_glossary_client_verified (client_id, verified),
  CONSTRAINT fk_glossary_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_glossary_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 6. Documentos de contexto subidos por cliente
CREATE TABLE client_documents (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NOT NULL,
  title VARCHAR(255) NOT NULL,
  file_path VARCHAR(500) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  extracted_text LONGTEXT NULL,
  status ENUM('pending', 'indexed', 'failed') NOT NULL DEFAULT 'pending',
  uploaded_by CHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_client_documents_client_status (client_id, status),
  KEY idx_client_documents_uploaded_by (uploaded_by),
  CONSTRAINT fk_client_documents_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_client_documents_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 7. Reuniones grabadas / traducidas
CREATE TABLE meetings (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NOT NULL,
  created_by CHAR(36) NOT NULL,
  title VARCHAR(255) NOT NULL,
  platform VARCHAR(60) NOT NULL DEFAULT 'browser',
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ended_at DATETIME(3) NULL,
  audio_path VARCHAR(500) NULL,
  status ENUM('live', 'processing', 'completed', 'failed') NOT NULL DEFAULT 'live',
  summary_md MEDIUMTEXT NULL,
  decisions_json JSON NULL,
  action_items_json JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_meetings_client_started (client_id, started_at),
  KEY idx_meetings_status (status),
  KEY idx_meetings_created_by (created_by),
  CONSTRAINT fk_meetings_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_meetings_created_by FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 8. Segmentos de transcripción y traducción
CREATE TABLE meeting_segments (
  id CHAR(36) NOT NULL,
  meeting_id CHAR(36) NOT NULL,
  speaker_label VARCHAR(80) NOT NULL DEFAULT 'remote',
  start_ms INT UNSIGNED NOT NULL,
  end_ms INT UNSIGNED NOT NULL,
  original_text TEXT NOT NULL,
  translated_text TEXT NULL,
  is_question BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_segments_meeting_start (meeting_id, start_ms),
  FULLTEXT KEY ft_segments_text (original_text, translated_text),
  CONSTRAINT fk_segments_meeting FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 9. Sugerencias de respuesta generadas en vivo y feedback
CREATE TABLE suggested_replies (
  id CHAR(36) NOT NULL,
  meeting_id CHAR(36) NOT NULL,
  segment_id CHAR(36) NULL,
  trigger_text TEXT NOT NULL,
  suggestions_json JSON NOT NULL,
  selected_index TINYINT UNSIGNED NULL,
  edited_reply TEXT NULL,
  rating ENUM('helpful', 'edited', 'dismissed') NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_suggested_replies_meeting (meeting_id),
  KEY idx_suggested_replies_segment (segment_id),
  CONSTRAINT fk_suggested_replies_meeting FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE,
  CONSTRAINT fk_suggested_replies_segment FOREIGN KEY (segment_id) REFERENCES meeting_segments (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 10. Banco de Q&A validados por cliente (auto-aprendizaje)
CREATE TABLE qa_memory (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NOT NULL,
  source_meeting_id CHAR(36) NULL,
  question_text TEXT NOT NULL,
  approved_answer_en TEXT NOT NULL,
  approved_answer_es TEXT NOT NULL,
  source ENUM('manual', 'feedback', 'extracted') NOT NULL DEFAULT 'feedback',
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  usage_count INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_qa_memory_client_verified (client_id, verified),
  KEY idx_qa_memory_source_meeting (source_meeting_id),
  FULLTEXT KEY ft_qa_memory_text (question_text, approved_answer_en, approved_answer_es),
  CONSTRAINT fk_qa_memory_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_qa_memory_meeting FOREIGN KEY (source_meeting_id) REFERENCES meetings (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 11. Fragmentos indexados para RAG híbrido (FULLTEXT + embedding float32)
CREATE TABLE knowledge_chunks (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NOT NULL,
  source_type ENUM('meeting', 'document', 'qa', 'note') NOT NULL,
  source_id CHAR(36) NOT NULL,
  content TEXT NOT NULL,
  embedding_blob LONGBLOB NULL,
  embedding_dim SMALLINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_chunks_client_source_type (client_id, source_type),
  KEY idx_chunks_source_id (source_id),
  FULLTEXT KEY ft_chunks_content (content),
  CONSTRAINT fk_chunks_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 12. Cola de trabajos en segundo plano (sin Redis)
CREATE TABLE processing_jobs (
  id CHAR(36) NOT NULL,
  type ENUM('post_meeting', 'ingest_doc', 'reembed') NOT NULL,
  payload_json JSON NOT NULL,
  status ENUM('pending', 'running', 'done', 'failed') NOT NULL DEFAULT 'pending',
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts TINYINT UNSIGNED NOT NULL DEFAULT 3,
  run_after DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_error TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_jobs_status_run_after (status, run_after, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

## Convenciones de Drizzle ORM y migraciones

- **Fuente única de verdad:** `apps/api/src/db/schema.ts` espejará exactamente las 12 tablas anteriores usando `drizzle-orm/mysql-core`.
- **Migraciones versionadas:** `drizzle-kit generate` crea archivos SQL en `apps/api/drizzle/`; `drizzle-kit migrate` los aplica de forma determinista en desarrollo y producción.
- **Formato de `embedding_blob`:** Buffer binario little-endian de `Float32Array` normalizado (L2 = 1). Así el producto punto equivale directamente a la similitud coseno en Node.js.
- **Limpieza de `sessions`:** Job ligero periódico elimina sesiones donde `expires_at < NOW()`.
- **Control de concurrencia del worker:**
  ```sql
  SELECT id, type, payload_json, attempts
  FROM processing_jobs
  WHERE status = 'pending' AND run_after <= NOW(3)
  ORDER BY run_after ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  ```
