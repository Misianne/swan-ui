import test from 'node:test';
import assert from 'node:assert/strict';
import { compareGallery, groups, sorts, statistics, validatePage } from './benchmark.mjs';

function fixture() {
  const calls = [];
  const rows = Array.from({ length: 7 }, (_, index) => ({ id: 'item-' + index }));
  return { calls, async read(target, path) {
    calls.push({ target, path });
    const query = new URL(path, 'http://fixture.invalid').searchParams;
    const group = query.get('group'), sort = query.get('sort'), requested = Number(query.get('page'));
    assert(groups.includes(group) && sorts.includes(sort));
    const items = group === '21st' ? [] : sort === 'latest' ? rows.toReversed() : rows;
    const page = Math.min(Math.max(1, Math.ceil(items.length / 3)), requested);
    return { status: 200, cacheControl: 'no-store', noSniff: 'nosniff', contentType: 'application/json',
      handler: target === 'go' ? 'go' : undefined, hasSetCookie: false,
      body: { items: items.slice((page - 1) * 3, page * 3), page, total: items.length,
        revision: 7, refreshIn: null, counts: { buttons: items.length }, sources: { [group]: items.length } },
      bytes: 150, decodedBytes: 250, headersMs: 1, networkMs: 2, decodeMs: 0.5, totalMs: 2.5,
      encoding: 'gzip' };
  } };
}

test('固定五来源、两排序、首末页矩阵在计时前后深比较，包含空来源', async () => {
  const source = fixture();
  const report = await compareGallery(source.read, { pageSize: 3, rounds: 2, cycles: 1, warmup: 1 });
  assert.equal(report.passed, true);
  assert.equal(report.correctness.length, 10);
  assert.deepEqual(report.workload.emptyGroups, ['21st']);
  assert.equal(report.workload.cases, 20);
  assert.equal(report.workload.distinctUrls, 18);
  for (const row of report.correctness) {
    assert.equal(row.total, row.group === '21st' ? 0 : 7);
    assert.equal(row.lastPage, row.group === '21st' ? 1 : 3);
    assert.equal(row.lastItems, row.group === '21st' ? 0 : 1);
    assert.match(row.firstIdsSha256, /^[a-f0-9]{64}$/);
  }
  assert.equal(report.measurements.length, 8);
  for (const row of report.measurements) {
    assert.equal(row.requests, 20);
    assert.equal(row.successes, 20);
    assert.equal(row.errors, 0);
    assert.deepEqual(row.networkMs, { min: 2, p50: 2, p95: 2, max: 2 });
    assert.deepEqual(row.decodeMs, { min: 0.5, p50: 0.5, p95: 0.5, max: 0.5 });
    assert.equal(row.bytes.p95, 150);
    assert.equal(row.decodedBytes.p95, 250);
  }
  assert(source.calls.every(call => /^\/api\/gallery\?group=/.test(call.path)));
  assert(source.calls.some(call => call.path.endsWith('page=3')));
  assert(!JSON.stringify(report).includes('fixture.invalid'));
});

test('比较拒绝不一致条目、总数、重复 ID、错误状态和缺少安全响应头', async () => {
  for (const alter of [
    result => result.body.items.reverse(),
    result => { result.body.total++; },
    result => { result.body.items[1] = result.body.items[0]; },
    result => { result.status = 503; },
    result => { result.cacheControl = undefined; },
    result => { result.noSniff = undefined; },
    result => { result.contentType = 'text/plain'; },
    result => { result.contentType = 'application/jsonp'; },
    result => { result.handler = 'node'; },
  ]) {
    const source = fixture();
    await assert.rejects(compareGallery(async (target, path) => {
      const result = await source.read(target, path);
      if (target === 'go') alter(result);
      return result;
    }, { pageSize: 3, cycles: 1 }), /Gallery benchmark failed/);
  }
});

test('两种排序均要求原始 refreshIn 为 null，即使双方返回相同倒计时也拒绝', async () => {
  for (const sort of sorts) for (const value of [0, 1500, undefined]) {
    const source = fixture();
    await assert.rejects(compareGallery(async (target, path) => {
      const result = await source.read(target, path);
      if (path.includes('sort=' + sort)) {
        if (value === undefined) delete result.body.refreshIn;
        else result.body.refreshIn = value;
      }
      return result;
    }, { pageSize: 3 }), { code: 'BENCH_REFRESH' });
  }
});

test('直连 Node 不得带处理器标记，双方均不得设置 Cookie', async () => {
  for (const [side, headers, code] of [
    ['node', { handler: 'go' }, 'BENCH_HANDLER'],
    ['node', { handler: 'node' }, 'BENCH_HANDLER'],
    ['go', { handler: undefined }, 'BENCH_HANDLER'],
    ['node', { hasSetCookie: true }, 'BENCH_COOKIE'],
    ['go', { hasSetCookie: true }, 'BENCH_COOKIE'],
  ]) {
    const source = fixture();
    await assert.rejects(compareGallery(async (target, path) => {
      const result = await source.read(target, path);
      if (target === side) Object.assign(result, headers);
      return result;
    }, { pageSize: 3 }), { code });
  }
});

test('首页与末页 URL 重复时保留首次结果，即使双方一起变化也在预热前失败', async () => {
  const source = fixture();
  let visits = 0;
  await assert.rejects(compareGallery(async (target, path) => {
    const result = await source.read(target, path);
    if (path.includes('group=21st') && ++visits > 2) result.body.counts.buttons++;
    return result;
  }, { pageSize: 3 }), { code: 'BENCH_BASELINE_CHANGED' });
  assert.equal(visits, 4);
});

test('停止信号传给计时请求，取消后不再发请求或将中断计入普通失败', async () => {
  const source = fixture(), stop = new AbortController();
  // 40 comparisons, 40 warmups and 80 serial samples precede the first concurrent batch.
  let calls = 0;
  await assert.rejects(compareGallery(async (target, path, signal) => {
    assert.equal(signal, stop.signal);
    if (++calls <= 160) return source.read(target, path);
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      if (calls === 164) stop.abort();
    });
  }, { pageSize: 3, cycles: 1, warmup: 1, signal: stop.signal }), { name: 'AbortError' });
  assert.equal(calls, 164);
});

test('最后一次复核拒绝计时后变化的目录，避免发布不一致的结果', async () => {
  const source = fixture();
  // 40 correctness calls, 40 warmup calls and 160 timed calls precede the final check.
  let calls = 0;
  await assert.rejects(compareGallery(async (target, path) => {
    const result = await source.read(target, path);
    if (++calls > 240) result.body.revision++;
    return result;
  }, { pageSize: 3, rounds: 2, cycles: 1, warmup: 1 }), { code: 'BENCH_FINAL_CHANGED' });
});

test('测量循环分别限制在一和四个并发请求内', async () => {
  const source = fixture();
  let active = 0, maximum = 0;
  await compareGallery(async (target, path) => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 1));
    try { return await source.read(target, path); }
    finally { active--; }
  }, { pageSize: 3, rounds: 2, cycles: 1, warmup: 1 });
  assert.equal(active, 0);
  assert.equal(maximum, 4);
});

test('测量中的失败计数保留，且报告不包含底层错误或响应正文', async () => {
  const source = fixture();
  // Initial correctness and one warmup pass make 80 requests in total.
  let calls = 0, rejected = false;
  const report = await compareGallery(async (target, path) => {
    calls++;
    if (!rejected && calls > 80 && target === 'go') {
      rejected = true;
      throw new Error('private loopback details must not be printed');
    }
    return source.read(target, path);
  }, { pageSize: 3, rounds: 2, cycles: 1, warmup: 1 });
  assert.equal(report.passed, false);
  assert.equal(report.measurements.reduce((sum, row) => sum + row.errors, 0), 1);
  assert.equal(report.measurements.reduce((sum, row) => sum + row.successes, 0), 159);
  assert(!JSON.stringify(report).includes('private loopback details'));
});

test('统计明确使用最近秩，校验零值和有界测量参数', async () => {
  assert.deepEqual(statistics([4, 1, 3, 2]), { min: 1, p50: 2, p95: 4, max: 4 });
  assert.deepEqual(statistics([0]), { min: 0, p50: 0, p95: 0, max: 0 });
  for (const values of [[], [-1], [NaN], [Infinity]]) assert.throws(() => statistics(values));
  assert.throws(() => validatePage({ items: [], page: 2, total: 0, revision: 1 }, 3, 2));
  for (const option of [{ rounds: 1 }, { cycles: 0 }, { warmup: 0 }, { rounds: 10 }]) {
    await assert.rejects(compareGallery(fixture().read, { pageSize: 3, ...option }), /Gallery benchmark failed/);
  }
});
