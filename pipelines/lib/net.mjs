// pipelines/lib/net.mjs: how the pipelines (and validation/flown.lib.mjs)
// download and keep what they download.
//
// An answer is checked before it is kept: a cached error page would be
// read as data by every later run, until someone deleted the file. So
// fetchText throws on any HTTP status but 2xx, and on an answer its check
// rejects, and cachedFetch writes a file only once fetchText has returned.
// JPL Horizons answers a query it cannot serve ("No ephemeris for target
// ...") with HTTP 200 and that message, so cachedHorizons checks that an
// answer which should hold a table does.
//
// Importing this module puts IPv4 first: some of the servers' IPv6
// addresses are unreachable from some networks, and Node tries them first.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns';

dns.setDefaultResultOrder('ipv4first');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ~/.cache/digital-orrery/<name...>, made if it is missing.
export function cacheDir(...name) {
  const dir = path.join(os.homedir(), '.cache', 'digital-orrery', ...name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// The body of url as text. headers, method and body go to fetch;
// timeoutMs aborts a request that takes longer. A failed request is tried
// again up to retries times, retryMs times the attempt's number later. An
// answer with a status other than 2xx, or one that check(text) rejects,
// throws; one check rejects is not tried again (Horizons would give the
// same message).
export async function fetchText(url, { headers = { 'User-Agent': 'digital-orrery data fetch' }, method, body, timeoutMs, check = null, retries = 0, retryMs = 5000 } = {}) {
  const host = new URL(url).host;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers, method, body, signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined });
      const text = await res.text();
      if (!res.ok) throw new Error(`${host}: HTTP ${res.status}: ${text.slice(0, 200)}`);
      if (check && !check(text)) throw Object.assign(new Error(`${host} gave an answer that is not what was asked for:\n${text.slice(-600)}`), { final: true });
      return text;
    } catch (err) {
      if (err.final || attempt > retries) throw err;
      console.warn(`  retry ${attempt} after: ${err.cause?.code ?? err.message}`);
      await sleep(retryMs * attempt);
    }
  }
}

// The text of url, kept in file: read from it when it is there, else
// fetched (fetchText, with the same options), written, and followed by a
// pause of delayMs, to be gentle on the server.
export async function cachedFetch(file, url, { delayMs = 0, ...options } = {}) {
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  const text = await fetchText(url, options);
  fs.writeFileSync(file, text);
  await sleep(delayMs);
  return text;
}

export const HORIZONS_API = 'https://ssd.jpl.nasa.gov/api/horizons.api';

// The Horizons API's URL for the query q (its parameters, quoted as the API
// takes them: COMMAND: "'499'").
export const horizonsUrl = (q) => `${HORIZONS_API}?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;

// Whether a Horizons answer holds a table ($$SOE to $$EOE).
export const hasTable = (text) => text.includes('$$SOE') && text.includes('$$EOE');

// cachedFetch of the Horizons query q. Unless q asks for no ephemeris
// (MAKE_EPHEM 'NO': an object's header alone), the answer must hold a
// table to be kept.
export const cachedHorizons = (file, q, options = {}) =>
  cachedFetch(file, horizonsUrl(q), { check: /^'?NO'?$/i.test(q.MAKE_EPHEM ?? '') ? null : hasTable, ...options });

// The rows of a Horizons table, between $$SOE and $$EOE, each split at its
// commas and trimmed (a CSV row ends in a comma, so its last field is '').
export function soeRows(text) {
  const i0 = text.indexOf('$$SOE'), i1 = text.indexOf('$$EOE');
  if (i0 < 0 || i1 < 0) throw new Error(`not a Horizons table:\n${text.slice(-600)}`);
  return text.slice(i0 + 5, i1).trim().split('\n').map((line) => line.split(',').map((s) => s.trim()));
}
