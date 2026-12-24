import fs from 'node:fs/promises';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { AudioChannel } from '@litra/shared';
import { wrapPcmAsWav } from '../ai/local-provider.js';

export class AudioStore {
  private readonly writeQueues = new Map<string, Promise<void>>();

  constructor(private readonly dataDir: string) {}

  meetingDir(meetingId: string): string {
    return path.join(this.dataDir, 'audio', meetingId);
  }

  channelPath(meetingId: string, channel: AudioChannel): string {
    return path.join(this.meetingDir(meetingId), `${channel}.pcm`);
  }

  wavPath(meetingId: string): string {
    return path.join(this.meetingDir(meetingId), 'meeting.wav');
  }

  relativeWavPath(meetingId: string): string {
    return path.posix.join('audio', meetingId, 'meeting.wav');
  }

  resolveRelativePath(relPath: string): string {
    const resolved = path.resolve(this.dataDir, relPath);
    const root = path.resolve(this.dataDir);
    if (!resolved.startsWith(root + path.sep) && resolved !== root) {
      throw new Error('Invalid storage path');
    }
    return resolved;
  }

  appendPcm(meetingId: string, channel: AudioChannel, pcm: Buffer): Promise<void> {
    if (pcm.byteLength === 0) return Promise.resolve();
    const key = `${meetingId}:${channel}`;
    const prev = this.writeQueues.get(key) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const dir = this.meetingDir(meetingId);
        await fs.mkdir(dir, { recursive: true });
        await fs.appendFile(this.channelPath(meetingId, channel), pcm);
      });
    this.writeQueues.set(key, next);
    return next;
  }

  async flush(meetingId: string): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const channel of ['remote', 'local'] as const) {
      const key = `${meetingId}:${channel}`;
      const p = this.writeQueues.get(key);
      if (p) tasks.push(p);
    }
    await Promise.allSettled(tasks);
  }

  async finalizeToWav(meetingId: string, sampleRate = 16000): Promise<string | null> {
    await this.flush(meetingId);
    const remoteFile = this.channelPath(meetingId, 'remote');
    const localFile = this.channelPath(meetingId, 'local');

    const hasRemote = existsSync(remoteFile);
    const hasLocal = existsSync(localFile);
    if (!hasRemote && !hasLocal) {
      return null;
    }

    const remoteBuf = hasRemote ? await fs.readFile(remoteFile) : Buffer.alloc(0);
    const localBuf = hasLocal ? await fs.readFile(localFile) : Buffer.alloc(0);

    let mixed: Buffer;
    if (hasRemote && hasLocal) {
      const maxLen = Math.max(remoteBuf.byteLength, localBuf.byteLength);
      const evenLen = maxLen - (maxLen % 2);
      mixed = Buffer.alloc(evenLen);
      for (let i = 0; i < evenLen; i += 2) {
        const a = i + 1 < remoteBuf.byteLength ? remoteBuf.readInt16LE(i) : 0;
        const b = i + 1 < localBuf.byteLength ? localBuf.readInt16LE(i) : 0;
        const sum = Math.max(-32768, Math.min(32767, a + b));
        mixed.writeInt16LE(sum, i);
      }
    } else {
      mixed = hasRemote ? remoteBuf : localBuf;
    }

    const wav = wrapPcmAsWav(mixed, sampleRate, 1, 16);
    await fs.mkdir(this.meetingDir(meetingId), { recursive: true });
    await fs.writeFile(this.wavPath(meetingId), wav);
    return this.relativeWavPath(meetingId);
  }

  getAudioStreamInfo(relPath: string, rangeHeader?: string): {
    totalSize: number;
    start: number;
    end: number;
    stream: ReturnType<typeof createReadStream>;
    isPartial: boolean;
  } | null {
    const absPath = this.resolveRelativePath(relPath);
    if (!existsSync(absPath)) return null;
    const totalSize = statSync(absPath).size;
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const spec = rangeHeader.slice(6).split('-');
      const start = Number.parseInt(spec[0] ?? '0', 10);
      const endRaw = spec[1] ? Number.parseInt(spec[1], 10) : totalSize - 1;
      const safeStart = Number.isNaN(start) ? 0 : Math.max(0, Math.min(start, totalSize - 1));
      const safeEnd = Number.isNaN(endRaw) ? totalSize - 1 : Math.max(safeStart, Math.min(endRaw, totalSize - 1));
      return {
        totalSize,
        start: safeStart,
        end: safeEnd,
        stream: createReadStream(absPath, { start: safeStart, end: safeEnd }),
        isPartial: true,
      };
    }
    return {
      totalSize,
      start: 0,
      end: Math.max(0, totalSize - 1),
      stream: createReadStream(absPath),
      isPartial: false,
    };
  }
}

export class DocumentStore {
  constructor(private readonly dataDir: string) {}

  resolveRelativePath(relPath: string): string {
    const resolved = path.resolve(this.dataDir, relPath);
    const root = path.resolve(this.dataDir);
    if (!resolved.startsWith(root + path.sep) && resolved !== root) {
      throw new Error('Invalid storage path');
    }
    return resolved;
  }

  async saveDocument(clientId: string, docId: string, filename: string, content: Buffer): Promise<string> {
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'document.txt';
    const relPath = path.posix.join('uploads', clientId, `${docId}-${safeName}`);
    const absPath = this.resolveRelativePath(relPath);
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, content);
    return relPath;
  }

  async readDocument(relPath: string): Promise<Buffer> {
    return fs.readFile(this.resolveRelativePath(relPath));
  }

  async deleteDocument(relPath: string): Promise<void> {
    try {
      await fs.unlink(this.resolveRelativePath(relPath));
    } catch {
      // Ignore already-deleted files
    }
  }
}
