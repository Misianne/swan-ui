// Only run inside the fixture that owns both freshly created loopback services.
// This module takes no URLs, sessions, credentials or user-supplied query text.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { arch, availableParallelism, cpus, platform, release } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

export const groups = Object.freeze(['all', 'glass', 'community', 'creator', '21st']);
export const sorts = Object.freeze(['latest', 'popular']);
const maxBody = 4 << 20;
const pathFor = (group, sort, page) => '/api/gallery?' + new URLSearchParams({ group, sort, page: String(page) });
const rounded = value => Number(value.toFixed(3));
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function ensure(condition, code) {
  if (!condition) throw Object.assign(new Error('Gallery benchmark failed'), { code });
}

export function statistics(values) {
  ensure(values.length > 0 && values.every(value => Number.isFinite(value) && value >= 0), 'BENCH_SAMPLES');
  const sorted = values.toSorted((a, b) => a - b);
  const quantile = q => rounded(sorted[Math.ceil(q * sorted.length) - 1]);
  return { min: rounded(sorted[0]), p50: quantile(0.5), p95: quantile(0.95), max: rounded(sorted.at(-1)) };
}

export function validatePage(body, pageSize, requestedPage) {
  ensure(body && Array.isArray(body.items) && Number.isSafeInteger(body.total) && body.total >= 0 &&
    Number.isSafeInteger(body.revision) && body.revision >= 0 &&
    Number.isSafeInteger(pageSize) && pageSize > 0, 'BENCH_PAGE');
  const last = Math.max(1, Math.ceil(body.total / pageSize));
  ensure(body.page === Math.min(last, requestedPage), 'BENCH_PAGE_NUMBER');
  ensure(body.items.length === Math.min(pageSize, Math.max(0, body.total - (body.page - 1) * pageSize)), 'BENCH_PAGE_SIZE');
  const ids = body.items.map(item => item.id);
  ensure(ids.every(id => typeof id === 'string') && new Set(ids).size === ids.length, 'BENCH_IDS');
  return { last, ids };
}

function responseHeaders(response, target) {
  ensure(response.status === 200 && response.cacheControl === 'no-store' &&
    response.contentType?.split(';', 1)[0].trim() === 'application/json' && response.noSniff === 'nosniff', 'BENCH_HEADERS');
  ensure(response.handler === (target === 'go' ? 'go' : undefined), 'BENCH_HANDLER');
  ensure(!response.hasSetCookie, 'BENCH_COOKIE');
}

function read(port, path, signal) {
  assert(Number.isInteger(port) && port > 0 && port <= 65535);
  assert.match(path, /^\/api\/gallery\?group=(?:all|glass|community|creator|21st)&sort=(?:latest|popular)&page=[1-9]\d*$/);
  const begin = performance.now();
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', signal,
      headers: { Accept: 'application/json', 'Accept-Encoding': 'gzip' }, timeout: 8000 }, res => {
      const headersAt = performance.now();
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > maxBody) res.destroy(Object.assign(new Error('body limit'), { code: 'BENCH_BODY_LIMIT' }));
        else chunks.push(chunk);
      });
      res.once('error', reject);
      res.once('end', () => {
        try {
          const bodyAt = performance.now();
          const raw = Buffer.concat(chunks);
          const encoding = res.headers['content-encoding'] || 'identity';
          ensure(['identity', 'gzip', 'br'].includes(encoding), 'BENCH_ENCODING');
          const decoded = encoding === 'gzip' ? gunzipSync(raw, { maxOutputLength: maxBody }) :
            encoding === 'br' ? brotliDecompressSync(raw, { maxOutputLength: maxBody }) : raw;
          const body = JSON.parse(decoded.toString('utf8'));
          const done = performance.now();
          resolve({ status: res.statusCode, body, cacheControl: res.headers['cache-control'],
            contentType: res.headers['content-type'], noSniff: res.headers['x-content-type-options'],
            handler: res.headers['x-swan-handler'], hasSetCookie: Object.hasOwn(res.headers, 'set-cookie'),
            encoding, bytes, decodedBytes: decoded.length,
            headersMs: headersAt - begin, networkMs: bodyAt - begin, decodeMs: done - bodyAt, totalMs: done - begin });
        } catch (error) { reject(error); }
      });
    });
    req.once('timeout', () => req.destroy(Object.assign(new Error('request timeout'), { code: 'BENCH_TIMEOUT' })));
    req.once('error', reject);
    req.end();
  });
}

// Injecting the reader permits offline tests of the matrix and measurement loop.
// The only live caller below supplies ports owned by this fixture, never URLs.
export async function compareGallery(reader, { pageSize, rounds = 2, cycles = 3, warmup = 2, signal } = {}) {
  ensure(Number.isSafeInteger(rounds) && rounds >= 2 && rounds <= 3 &&
    Number.isSafeInteger(cycles) && cycles >= 1 && cycles <= 5 &&
    Number.isSafeInteger(warmup) && warmup >= 1 && warmup <= 3, 'BENCH_OPTIONS');
  const cases = [], references = new Map(), correctness = [];
  const query = async (target, path) => {
    signal?.throwIfAborted();
    const response = await reader(target, path, signal);
    signal?.throwIfAborted();
    responseHeaders(response, target);
    // Neither latest nor popular has a countdown, even on an empty page.
    ensure(response.body?.refreshIn === null, 'BENCH_REFRESH');
    return response;
  };
  const checkPair = async (group, sort, page) => {
    const path = pathFor(group, sort, page);
    const go = await query('go', path), node = await query('node', path);
    ensure(isDeepStrictEqual(go.body, node.body), 'BENCH_MISMATCH');
    const details = validatePage(go.body, pageSize, page);
    if (references.has(path)) ensure(isDeepStrictEqual(go.body, references.get(path)), 'BENCH_BASELINE_CHANGED');
    else references.set(path, structuredClone(go.body));
    return { path, go, details };
  };
  for (const group of groups) for (const sort of sorts) {
    const first = await checkPair(group, sort, 1);
    const last = await checkPair(group, sort, first.details.last);
    ensure(first.go.body.total === last.go.body.total && first.go.body.revision === last.go.body.revision,
      'BENCH_BASELINE_CHANGED');
    // Retain both positions even when a group is empty or has only one page.
    cases.push(first.path, last.path);
    correctness.push({ group, sort, total: first.go.body.total, firstPage: 1,
      lastPage: first.details.last, firstItems: first.details.ids.length, lastItems: last.details.ids.length,
      firstIdsSha256: digest(first.details.ids), lastIdsSha256: digest(last.details.ids),
      responseSha256: digest(first.go.body) });
  }
  for (let pass = 0; pass < warmup; pass++) for (const target of ['node', 'go']) for (const path of cases) {
    const response = await query(target, path);
    ensure(isDeepStrictEqual(response.body, references.get(path)), 'BENCH_WARMUP_CHANGED');
  }
  const measurements = [];
  for (const concurrency of [1, 4]) for (let round = 1; round <= rounds; round++) {
    // Alternate service order to reduce systematic first-run and warm-cache bias.
    for (const target of round % 2 ? ['node', 'go'] : ['go', 'node']) {
      const tasks = Array.from({ length: cycles }, () => cases).flat();
      const samples = [], errors = new Map();
      const begin = performance.now();
      let next = 0;
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (next < tasks.length) {
          const path = tasks[next++];
          try {
            const result = await query(target, path);
            ensure(isDeepStrictEqual(result.body, references.get(path)), 'BENCH_SAMPLE_CHANGED');
            samples.push(result);
          } catch (error) {
            signal?.throwIfAborted();
            const code = /^BENCH_[A-Z_]+$/.test(error.code || '') ? error.code : 'BENCH_REQUEST_FAILED';
            errors.set(code, (errors.get(code) || 0) + 1);
          }
        }
      }));
      measurements.push({ target, concurrency, round, requests: tasks.length, successes: samples.length,
        errors: [...errors.values()].reduce((sum, count) => sum + count, 0), errorCodes: Object.fromEntries(errors),
        elapsedMs: rounded(performance.now() - begin),
        ...Object.fromEntries(['headersMs', 'networkMs', 'decodeMs', 'totalMs', 'bytes', 'decodedBytes']
          .map(key => [key, samples.length ? statistics(samples.map(sample => sample[key])) : null])),
        encodings: [...new Set(samples.map(sample => sample.encoding))].sort() });
    }
  }
  // Recheck the entire matrix after timing. A changing catalog invalidates a run.
  for (const path of new Set(cases)) for (const target of ['go', 'node']) {
    const result = await query(target, path);
    ensure(isDeepStrictEqual(result.body, references.get(path)), 'BENCH_FINAL_CHANGED');
  }
  return { schema: 'swan-gallery-benchmark-v1', passed: measurements.every(row => row.errors === 0),
    workload: { groups, sorts, pageSize, positions: ['first', 'last'], cases: cases.length,
      distinctUrls: references.size, warmupPasses: warmup, rounds, cycles, concurrency: [1, 4], acceptEncoding: 'gzip',
      identity: 'one freshly seeded demo snapshot shared by both services',
      emptyGroups: [...new Set(correctness.filter(row => row.total === 0).map(row => row.group))] },
    correctness, measurements,
    limitations: ['Same-machine loopback only, not a production load or latency guarantee.',
      'networkMs includes service work and loopback transport through the complete response body.',
      'decodeMs includes decompression, UTF-8 decoding and JSON parsing in Node, not browser rendering.',
      'The Node demo, publication source and benchmark share an event loop.',
      'Browser layout, paint, account writes, external sources, and PostgreSQL deep pagination are not measured.',
      'Fresh synthetic IDs and timestamps may vary across runs. No publication changes occur within one run.'] };
}

export async function benchmarkGallery(goPort, nodePort, { pageSize, manifestSha256, stop }) {
  stop.throwIfAborted();
  // Capture the tested revision before timing and keep Go metadata lookup offline.
  const command = (name, args) => execFileSync(name, args, { cwd: new URL('../../../', import.meta.url),
    env: { ...process.env, GOENV: 'off', GOWORK: 'off', GOPROXY: 'off', GOTOOLCHAIN: 'local' },
    windowsHide: true, encoding: 'utf8', timeout: 20_000 }).trim();
  const environment = { platform: platform(), release: release(), arch: arch(), node: process.version,
    go: command('go', ['version']), cpu: cpus()[0]?.model || 'unknown', parallelism: availableParallelism(),
    commit: command('git', ['rev-parse', 'HEAD']), manifestSha256 };
  const signal = AbortSignal.any([stop, AbortSignal.timeout(150_000)]);
  const report = await compareGallery((target, path, signal) =>
    read(target === 'go' ? goPort : nodePort, path, signal), { pageSize, signal });
  return { ...report, environment };
}
