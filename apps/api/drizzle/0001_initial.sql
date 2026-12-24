CREATE TABLE IF NOT EXISTS users (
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

CREATE TABLE IF NOT EXISTS sessions (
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

CREATE TABLE IF NOT EXISTS clients (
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

CREATE TABLE IF NOT EXISTS client_members (
  client_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  permission ENUM('owner', 'editor', 'viewer') NOT NULL DEFAULT 'editor',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (client_id, user_id),
  KEY idx_client_members_user_id (user_id),
  CONSTRAINT fk_client_members_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_client_members_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS glossary_terms (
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

CREATE TABLE IF NOT EXISTS client_documents (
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

CREATE TABLE IF NOT EXISTS meetings (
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

CREATE TABLE IF NOT EXISTS meeting_segments (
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

CREATE TABLE IF NOT EXISTS suggested_replies (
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

CREATE TABLE IF NOT EXISTS qa_memory (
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

CREATE TABLE IF NOT EXISTS knowledge_chunks (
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

CREATE TABLE IF NOT EXISTS processing_jobs (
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
