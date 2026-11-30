// #846: エディタのサーバーの Host・Origin 検査。別サイトからの書き込み・計算の起動と DNS rebinding を 403 で断る。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { checkRequestOrigin, startEditorServer } from '../tools/editor/serve.mjs';

test('checkRequestOrigin: Host の検査', () => {
  const P = 5173;
  for (const host of ['127.0.0.1:5173', 'localhost:5173', 'LOCALHOST:5173']) assert.equal(checkRequestOrigin({ method: 'GET', host }, P), null, host);
  for (const host of ['evil.example:5173', '127.0.0.1:5174', '127.0.0.1', 'evil.example', undefined]) assert.ok(checkRequestOrigin({ method: 'GET', host }, P), String(host));
});

test('checkRequestOrigin: GET・HEAD 以外は Origin が自分のときだけ（無ければ通す）', () => {
  const P = 5173;
  const host = '127.0.0.1:5173';
  assert.ok(checkRequestOrigin({ method: 'POST', host, origin: 'http://evil.example' }, P));
  assert.ok(checkRequestOrigin({ method: 'PUT', host, origin: 'http://127.0.0.1:9999' }, P));
  assert.ok(checkRequestOrigin({ method: 'POST', host, origin: 'null' }, P));
  assert.equal(checkRequestOrigin({ method: 'POST', host, origin: 'http://127.0.0.1:5173' }, P), null);
  assert.equal(checkRequestOrigin({ method: 'POST', host, origin: 'http://localhost:5173' }, P), null);
  assert.equal(checkRequestOrigin({ method: 'POST', host }, P), null);
  assert.equal(checkRequestOrigin({ method: 'GET', host, origin: 'http://evil.example' }, P), null);
});

function request(port, { method = 'GET', urlPath, headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {
      let s = '';
      res.on('data', (c) => { s += c; });
      res.on('end', () => resolve({ status: res.statusCode, text: s }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('結合: 別 Host は全パスで 403、別 Origin の POST /api/publish は公開を始めず 403、Origin 無しの GET は通る', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-origin-'));
  const lessonsDir = path.join(tmp, 'lessons');
  fs.mkdirSync(lessonsDir);
  const calls = [];
  const server = await startEditorServer({ port: 0, lessonsDir, draftsDir: path.join(tmp, 'drafts'), backupsDir: path.join(tmp, 'backups'), publishRoot: tmp, publishRun: async (cmd, args) => { calls.push([cmd, ...args].join(' ')); return { stdout: '', stderr: '' }; } });
  const port = server.address().port;
  try {
    const a = await request(port, { urlPath: '/', headers: { Host: 'evil.example' } });
    assert.equal(a.status, 403);
    const b = await request(port, { urlPath: '/api/lessons', headers: { Host: `evil.example:${port}` } });
    assert.equal(b.status, 403);
    assert.ok(JSON.parse(b.text).messages[0]);
    const c = await request(port, { method: 'POST', urlPath: '/api/publish', headers: { Origin: 'http://evil.example' } });
    assert.equal(c.status, 403);
    const st = JSON.parse((await request(port, { urlPath: '/api/publish/status' })).text);
    assert.equal(st.running, false);
    assert.equal(st.done, false);
    assert.deepEqual(calls, []);
    const d = await request(port, { urlPath: '/api/lessons' });
    assert.equal(d.status, 200);
  } finally { server.close(); }
});
