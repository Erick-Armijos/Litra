import { buildLitraApp } from './app.js';
import { loadConfig } from './config.js';

async function main() {
  const cfg = loadConfig();
  const ctx = await buildLitraApp(cfg);

  const shutdown = async () => {
    await ctx.close();
    process.exit(0);
  };
  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });

  await ctx.app.listen({ host: cfg.host, port: cfg.port });
  ctx.app.log.info(`Litra API listening on http://${cfg.host}:${cfg.port} (AI_PROVIDER=${cfg.aiProvider})`);
}

main().catch((err) => {
  console.error('Failed to start Litra API:', err);
  process.exit(1);
});
