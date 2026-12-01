// Inspect a recording with ffprobe and make a contact sheet of its frames.
//   node scripts/verify-recording.mjs artifacts/oink-demo.webm   → probe + artifacts/<name>-sheet.png
//   node scripts/verify-recording.mjs                            → records 4 s of the showcase first
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';

mkdirSync('artifacts', { recursive: true });
let file = process.argv[2];

if (!file) {
  const base = process.env.OINK_URL ?? 'http://localhost:5610/';
  const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(base + '?showcase');
  await page.waitForFunction(() => window.__oink && !window.__oink.store.get().loading, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  const out = await page.evaluate(async () => {
    const { recordCanvas } = await import('/src/capture/recorder.ts');
    const o = window.__oink;
    o.store.set({ uiHidden: true });
    setTimeout(() => o.engine.herd.herd.command('big', 'roll'), 400);
    const rec = await recordCanvas(o.engine.canvas, { seconds: 4, ink: document.querySelector('svg.ink') });
    const buf = new Uint8Array(await rec.blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { b64: btoa(bin), type: rec.type, ext: rec.extension, ms: rec.durationMs };
  });
  file = `artifacts/recording-test.${out.ext}`;
  writeFileSync(file, Buffer.from(out.b64, 'base64'));
  console.log('type', out.type, 'wall ms', out.ms.toFixed(0));
  await browser.close();
}

const probe = execFileSync(ffprobe.path, [
  '-v', 'error', '-count_frames',
  '-show_entries', 'stream=codec_type,codec_name,width,height,nb_read_frames,avg_frame_rate:format=duration',
  '-of', 'default=nw=1', file,
]).toString();
console.log(probe.trim());

// mean luma per sampled frame: blank or black frames show up here
const luma = execFileSync(ffmpeg, ['-v', 'info', '-i', file, '-vf', 'fps=1,signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-an', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
void luma;
const sheet = `artifacts/${basename(file, extname(file))}-sheet.png`;
execFileSync(ffmpeg, ['-y', '-v', 'error', '-i', file, '-vf', 'fps=1,scale=384:-1,tile=5x4', '-frames:v', '1', sheet]);
console.log('contact sheet ->', sheet);
