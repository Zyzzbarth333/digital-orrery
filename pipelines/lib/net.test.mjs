// pipelines/lib/net.test.mjs: net.mjs keeps an answer only once it has
// checked it. An error page (HTTP 429, or Horizons' HTTP 200 "No ephemeris
// for target") must not be cached, or every later run reads it as data.
// fetch is a stand-in here, so nothing goes to the network.
// Run: node pipelines/lib/net.test.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cachedFetch, cachedHorizons, fetchText, horizonsUrl, soeRows } from './net.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`ok ${n} ${name}`); };

// A Horizons vector table as the API sends it (CSV, abridged).
const TABLE = `API VERSION: 1.2
*******************************************************************************
 Target body name: Mars (499)
$$SOE
2461000.500000000, A.D. 2025-Nov-21 00:00:00.0000, -1.3E+08, 2.0E+08, 9.1E+07, -2.1E+01, -1.0E+01, -4.1E+00,
2461001.500000000, A.D. 2025-Nov-22 00:00:00.0000, -1.4E+08, 1.9E+08, 9.0E+07, -2.0E+01, -1.1E+01, -4.2E+00,
$$EOE
*******************************************************************************`;
const NO_EPHEMERIS = `API VERSION: 1.2
No ephemeris for target "Juno (spacecraft)" prior to A.D. 2011-AUG-05 17:18:06.0000 TD`;
const HEADER = `API VERSION: 1.2
 Revised: Mar 12, 2021             Io  / (Jupiter)                          501
  Mean radius (km)       = 1821.49`;

// fetch answers from a queue, and counts its calls; the retries' notes
// (console.warn) are kept, not printed, so the log reads the same each run.
let calls = 0, queue = [];
globalThis.fetch = async () => { calls++; const [status, text] = queue.shift(); return new Response(text, { status }); };
const answer = (...a) => { calls = 0; queue = a; };
const warned = [];
console.warn = (s) => warned.push(s);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orrery-net-test-'));
const file = (name) => path.join(dir, name);
const Q = { format: 'text', COMMAND: "'499'", EPHEM_TYPE: "'VECTORS'", CENTER: "'500@10'" };

try {
  await ok('soeRows reads a table: each row split at its commas and trimmed', () => {
    const rows = soeRows(TABLE);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[1].slice(0, 3), ['2461001.500000000', 'A.D. 2025-Nov-22 00:00:00.0000', '-1.4E+08']);
    assert.equal(rows[0].at(-1), '');
  });

  await ok('soeRows throws on an answer with no table', () => {
    assert.throws(() => soeRows(NO_EPHEMERIS), /not a Horizons table/);
  });

  await ok('horizonsUrl quotes each value as the pipelines always did', () => {
    assert.equal(horizonsUrl(Q), "https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='499'&EPHEM_TYPE='VECTORS'&CENTER='500%4010'");
  });

  await ok('a table is kept, and the next call reads it from the file', async () => {
    answer([200, TABLE]);
    assert.equal(await cachedHorizons(file('mars.txt'), Q), TABLE);
    assert.equal(fs.readFileSync(file('mars.txt'), 'utf8'), TABLE);
    answer();
    assert.equal(await cachedHorizons(file('mars.txt'), Q), TABLE);
    assert.equal(calls, 0);
  });

  await ok('an HTTP 429 page throws and is not kept', async () => {
    answer([429, 'Too Many Requests']);
    await assert.rejects(cachedFetch(file('busy.txt'), horizonsUrl(Q)), /HTTP 429/);
    assert.equal(fs.existsSync(file('busy.txt')), false);
  });

  await ok("Horizons' HTTP 200 'No ephemeris' answer throws and is not kept", async () => {
    answer([200, NO_EPHEMERIS]);
    await assert.rejects(cachedHorizons(file('juno.txt'), Q), /No ephemeris/);
    assert.equal(fs.existsSync(file('juno.txt')), false);
  });

  await ok('a header asked for alone (MAKE_EPHEM NO) needs no table to be kept', async () => {
    answer([200, HEADER]);
    assert.equal(await cachedHorizons(file('hdr_501.txt'), { ...Q, OBJ_DATA: "'YES'", MAKE_EPHEM: "'NO'" }), HEADER);
    assert.equal(fs.existsSync(file('hdr_501.txt')), true);
  });

  await ok('a failed request is tried again, up to retries times', async () => {
    answer([503, 'Service Unavailable'], [200, TABLE]);
    assert.equal(await fetchText(horizonsUrl(Q), { retries: 1, retryMs: 0 }), TABLE);
    assert.equal(calls, 2);
    assert.match(warned.at(-1), /retry 1 after: ssd\.jpl\.nasa\.gov: HTTP 503/);
    answer([503, 'Service Unavailable'], [503, 'Service Unavailable']);
    await assert.rejects(fetchText(horizonsUrl(Q), { retries: 1, retryMs: 0 }), /HTTP 503/);
  });

  await ok('an answer its check rejects is not tried again', async () => {
    answer([200, NO_EPHEMERIS], [200, TABLE]);
    await assert.rejects(fetchText(horizonsUrl(Q), { check: () => false, retries: 3, retryMs: 0 }));
    assert.equal(calls, 1);
  });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`net: ${n} passed`);
