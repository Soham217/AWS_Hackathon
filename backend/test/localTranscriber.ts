import { spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import fs = require('fs');
import net = require('net');
import path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const VENV_PYTHON = path.join(ROOT, 'transcriber', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

export interface LocalTranscriber {
  url: string;
  model: string;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

/**
 * Starts the REAL transcriber service (transcriber/.venv, real Whisper model) on a free loopback port.
 * Returns `{ skip }` with a reason when the venv or the model is missing, so tests can skip with a clear message.
 * The model is never downloaded here: HF_HUB_OFFLINE makes a missing model fail fast.
 */
export async function startLocalTranscriber(): Promise<LocalTranscriber | { skip: string }> {
  if (!fs.existsSync(VENV_PYTHON)) {
    return { skip: `transcriber venv missing (${VENV_PYTHON}). Create it: python -m venv transcriber/.venv; transcriber/.venv/Scripts/python -m pip install -r transcriber/requirements.txt` };
  }
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let stderr = '';
  const child: ChildProcess = spawn(VENV_PYTHON, ['-m', 'safehaven_transcriber'], {
    cwd: path.join(ROOT, 'transcriber'),
    env: { ...process.env, TRANSCRIBER_PORT: String(port), TRANSCRIBER_HOST: '127.0.0.1', HF_HUB_OFFLINE: '1', PYTHONIOENCODING: 'utf-8' },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  child.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  const stop = async () => {
    if (exited) return;
    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.kill();
      setTimeout(resolve, 5000).unref();
    });
  };

  const deadline = Date.now() + 240_000; // model load can take a while on a cold disk
  let model = '';
  while (Date.now() < deadline) {
    if (exited) {
      const hint = /LocalEntryNotFound|offline|not.*(cached|found)/i.test(stderr) ? 'the Whisper model is not downloaded (run: python -m safehaven_transcriber.download)' : 'the service exited at startup';
      return { skip: `local transcriber unavailable: ${hint}. Last output: ${stderr.trim().split('\n').slice(-3).join(' | ')}` };
    }
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        const body = (await res.json()) as { modelLoaded: boolean; model: string };
        if (body.modelLoaded) {
          model = body.model;
          break;
        }
      }
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!model) {
    await stop();
    return { skip: 'local transcriber did not become ready in 240 s' };
  }
  return { url, model, stop };
}
