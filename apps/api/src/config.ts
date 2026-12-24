import path from 'node:path';

export interface AppConfig {
  host: string;
  port: number;
  corsOrigin: string;
  logLevel: string;
  databaseUrl: string;
  dataDir: string;
  sessionTtlHours: number;
  allowSelfRegister: boolean;
  aiProvider: 'mock' | 'local';
  gpu1SttUrl: string;
  gpu1SttModel: string;
  gpu1EmbedUrl: string;
  embedModel: string;
  gpu1DiarizeUrl: string;
  gpu2LlmUrl: string;
  gpu2LlmModel: string;
  workerEnabled: boolean;
  workerPollMs: number;
  workerPauseOnLive: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const aiProviderRaw = (env.AI_PROVIDER ?? 'mock').toLowerCase();
  const aiProvider = aiProviderRaw === 'local' ? 'local' : 'mock';
  return {
    host: env.HOST ?? '0.0.0.0',
    port: Number(env.PORT ?? 3001),
    corsOrigin: env.CORS_ORIGIN ?? '*',
    logLevel: env.LOG_LEVEL ?? 'info',
    databaseUrl: env.DATABASE_URL ?? 'mysql://litra:litra_dev_password@127.0.0.1:3306/litra',
    dataDir: path.resolve(env.DATA_DIR ?? './data'),
    sessionTtlHours: Number(env.SESSION_TTL_HOURS ?? 168),
    allowSelfRegister: (env.ALLOW_SELF_REGISTER ?? 'true').toLowerCase() !== 'false',
    aiProvider,
    gpu1SttUrl: env.GPU1_STT_URL ?? 'http://127.0.0.1:8001',
    gpu1SttModel: env.GPU1_STT_MODEL ?? 'Systran/faster-whisper-large-v3-turbo',
    gpu1EmbedUrl: env.GPU1_EMBED_URL ?? 'http://127.0.0.1:8002',
    embedModel: env.EMBED_MODEL ?? 'BAAI/bge-m3',
    gpu1DiarizeUrl: env.GPU1_DIARIZE_URL ?? '',
    gpu2LlmUrl: env.GPU2_LLM_URL ?? 'http://127.0.0.1:8003',
    gpu2LlmModel: env.GPU2_LLM_MODEL ?? 'Qwen/Qwen2.5-14B-Instruct-AWQ',
    workerEnabled: (env.WORKER_ENABLED ?? 'true').toLowerCase() !== 'false',
    workerPollMs: Number(env.WORKER_POLL_MS ?? 1000),
    workerPauseOnLive: (env.WORKER_PAUSE_ON_LIVE ?? 'true').toLowerCase() !== 'false',
  };
}
