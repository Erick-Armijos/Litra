import { DesktopAudioBridge } from './bridge.js';

async function main() {
  const wsUrl = process.env.LITRA_WS_URL;
  const token = process.env.LITRA_TOKEN;
  if (!wsUrl || !token) {
    console.error('Usage: LITRA_WS_URL=wss://litra.local/ws/meetings/<id> LITRA_TOKEN=<token> node dist/cli.js');
    console.error('Pipe 16kHz mono s16le PCM into stdin (e.g. from ffmpeg WASAPI/dshow loopback).');
    process.exit(1);
  }

  const bridge = new DesktopAudioBridge({
    wsUrl,
    token,
    channel: process.env.LITRA_CHANNEL === 'local' ? 'local' : 'remote',
    onEvent: (ev) => {
      if (ev.type === 'transcript.final') {
        console.log(`[${ev.payload.speakerLabel}] ${ev.payload.text}`);
      } else if (ev.type === 'translation.final') {
        console.log(`  => ${ev.payload.translatedText}`);
      } else if (ev.type === 'suggestion.ready') {
        console.log('  [SUGERENCIAS]');
        for (const opt of ev.payload.options) {
          console.log(`   - EN: ${opt.en}`);
          console.log(`     ES: ${opt.es}`);
        }
      }
    },
  });

  const authOk = await bridge.connect();
  console.log(`Connected to meeting ${authOk.payload.meetingId} (${authOk.payload.clientName})`);

  const shutdown = async () => {
    await bridge.endAndClose();
    process.exit(0);
  };
  process.on('SIGINT', () => {
    void shutdown();
  });

  await bridge.pipePcmStream(process.stdin);
  await bridge.endAndClose();
}

main().catch((err) => {
  console.error('Desktop bridge error:', err);
  process.exit(1);
});
