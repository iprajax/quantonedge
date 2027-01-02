#!/usr/bin/env node
/**
 * Uploads a built site to a Cloud Storage bucket so the bucket sends as few bytes as possible.
 *
 *   - Text files are stored Brotli-compressed at the highest level (about 17% smaller than gzip). The bucket serves
 *     what it stores: it never compresses by itself. Use --compression gzip if the bucket is read directly by clients
 *     that may not accept Brotli (the bucket can undo gzip for them, not Brotli); behind a CDN, Brotli is fine.
 *   - Every file gets a Cache-Control: hashed file names for a year, pages and the small files that say which date's data
 *     is current always rechecked (Cloud Storage itself holds on to public files otherwise), other text (data) four
 *     hours in the browser and a day at the CDN, images a week.
 *
 * Prints the plan and stops unless --go is given.
 *
 *   node publish-gcs.mjs <folder> --bucket <bucket> --path /<folder-in-bucket> [--compression br|gzip|none] [--go]
 *   (or PUBLISH_BUCKET / PUBLISH_PATH in the environment)
 *   --only a.json,history uploads just those files and folders, so <folder> need not be a whole site.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const src = path.resolve(args.find((a, i) => !a.startsWith('--') && !(args[i - 1] || '').match(/^--(bucket|path|compression|only)$/)) || 'dist');
const bucket = flag('bucket') || process.env.PUBLISH_BUCKET;
const dest = (flag('path') || process.env.PUBLISH_PATH || '').replace(/^\/+|\/+$/g, '');
const compression = flag('compression') || 'br';
const only = flag('only')?.split(',');
const go = args.includes('--go');
if (!bucket || !dest) {
  console.error('Give --bucket and --path (or set PUBLISH_BUCKET and PUBLISH_PATH).');
  process.exit(2);
}
if (!only && !fs.existsSync(path.join(src, 'index.html'))) {
  console.error(`${src} has no index.html - build first.`);
  process.exit(2);
}

const TEXT = new Set(['js', 'mjs', 'css', 'json', 'html', 'svg', 'map', 'txt', 'xml', 'webmanifest', 'csv', 'md']);
const POLICY = {
  hashed: 'public,max-age=31536000,immutable',
  page: 'no-cache',
  data: 'public,max-age=14400,s-maxage=86400,stale-while-revalidate=86400',
  image: 'public,max-age=604800',
};
const ALWAYS_RECHECK = new Set(['landing_core.json', 'data_version.json']);
const kindOf = (rel) => {
  if (ALWAYS_RECHECK.has(path.basename(rel))) return 'page';
  const ext = rel.split('.').pop().toLowerCase();
  const top = !rel.includes('/');
  if (top && ['html', 'webmanifest', 'txt', 'xml'].includes(ext)) return 'page';
  if (/[-.][A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(path.basename(rel)) && /^(assets|static|_next|build)\//.test(rel)) return 'hashed';
  return TEXT.has(ext) ? 'data' : 'image';
};
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const pack = (buf) =>
  compression === 'br'
    ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
    : zlib.gzipSync(buf, { level: 9 });

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-'));
const groups = new Map(); // "<kind>|<encoded>" -> { dir, files, raw, stored }
for (const file of walk(src)) {
  const rel = path.relative(src, file).split(path.sep).join('/');
  if (only && !only.some((o) => rel === o || rel.startsWith(`${o}/`))) continue;
  const kind = kindOf(rel);
  const raw = fs.readFileSync(file);
  let body = raw;
  let encoded = false;
  if (compression !== 'none' && TEXT.has(rel.split('.').pop().toLowerCase()) && raw.length > 256) {
    const packed = pack(raw);
    if (packed.length < raw.length * 0.95) {
      body = packed;
      encoded = true;
    }
  }
  const key = `${kind}|${encoded ? compression : 'plain'}`;
  if (!groups.has(key)) groups.set(key, { kind, encoded, dir: path.join(stage, key.replace('|', '-')), files: 0, raw: 0, stored: 0 });
  const g = groups.get(key);
  const out = path.join(g.dir, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, body);
  g.files++;
  g.raw += raw.length;
  g.stored += body.length;
}

const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
const target = `gs://${bucket}/${dest}`;
console.log(`${src} -> ${target}   compression: ${compression}   ${go ? 'UPLOADING' : 'plan only (add --go to upload)'}`);
let raw = 0;
let stored = 0;
for (const g of [...groups.values()].sort((a, b) => b.stored - a.stored)) {
  raw += g.raw;
  stored += g.stored;
  console.log(`  ${g.kind.padEnd(6)} ${String(g.files).padStart(4)} files  ${mb(g.raw).padStart(9)} -> ${mb(g.stored).padStart(9)}  ${g.encoded ? compression.padEnd(5) : 'as is'}  Cache-Control: ${POLICY[g.kind]}`);
}
console.log(`  total ${mb(raw)} -> ${mb(stored)} stored (${Math.round((1 - stored / raw) * 100)}% less leaves the bucket)`);

if (go) {
  // Some Python versions break "gcloud storage"; pick one that loads it.
  const env = { ...process.env };
  const loads = (e) => spawnSync('gcloud', ['storage', 'cp', '--help'], { env: e, stdio: 'ignore' }).status === 0;
  if (!loads(env)) {
    for (const py of ['python3.13', 'python3.12', 'python3.11']) {
      const found = spawnSync('which', [py], { encoding: 'utf8' }).stdout.trim();
      if (found && loads({ ...env, CLOUDSDK_PYTHON: found })) {
        env.CLOUDSDK_PYTHON = found;
        break;
      }
    }
  }
  // Pages and the files that name the newest version go last, once everything they point to is there.
  for (const g of [...groups.values()].sort((a, b) => (a.kind === 'page') - (b.kind === 'page'))) {
    const entries = fs.readdirSync(g.dir).map((e) => path.join(g.dir, e));
    const extra = g.encoded ? [`--content-encoding=${compression === 'br' ? 'br' : 'gzip'}`] : [];
    execFileSync('gcloud', ['storage', 'cp', '-r', ...entries, `${target}/`, `--cache-control=${POLICY[g.kind]}`, ...extra, '--quiet'], { env, stdio: 'inherit' });
  }
  console.log('Uploaded. Purge the CDN cache for this path so the new files are picked up.');
}
fs.rmSync(stage, { recursive: true, force: true });
