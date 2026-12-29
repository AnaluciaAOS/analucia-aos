// ORD-0082 part 1 (OBS-301): one function that compares the SHA-256 of a file with the first token of a hash file, the same
// on every platform. `sha256sum` on Windows prints "<hash> *<file>" (the `*` marks binary mode) and the file may have CRLF
// lines: a check that cut this with tr, cut, sed or awk once left the `*` in the text and could never pass.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HEX64 = /^[0-9a-f]{64}$/;

// The hash a hash file states: its first token, with any BOM, `*` and CR ignored; null when it holds none.
export function statedHash(text) {
  const first = String(text ?? '').replace(/^﻿/, '').replace(/\r/g, '').split('\n').map((l) => l.trim()).find(Boolean);
  if (!first) return { empty: true, hash: null };
  const token = first.split(/\s+/)[0].replace(/^\*+/, '').toLowerCase();
  return { empty: false, hash: HEX64.test(token) ? token : null, token };
}

// { state: 'same' | 'different' | 'nofile' | 'nohashfile' | 'empty' | 'malformed', actual, stated }
export function compareFileHash(root, file, hashFile) {
  const f = resolve(root, file);
  const h = resolve(root, hashFile);
  if (!existsSync(f)) return { state: 'nofile' };
  if (!existsSync(h)) return { state: 'nohashfile' };
  const stated = statedHash(readFileSync(h, 'utf8'));
  if (stated.empty) return { state: 'empty' };
  if (!stated.hash) return { state: 'malformed', token: stated.token };
  const actual = createHash('sha256').update(readFileSync(f)).digest('hex');
  return { state: actual === stated.hash ? 'same' : 'different', actual, stated: stated.hash };
}

// A check command that cuts the output of a hash tool with another tool: the `*` of Windows breaks it (OBS-301).
const HASH_PIPE = /\b(?:sha256sum|shasum|md5sum)\b[^\n|;&]*\|\s*(?:tr|cut|sed|awk)\b/;
export const hashPipeProblem = (cmd) => (HASH_PIPE.test(String(cmd ?? '')) ? 'it pipes sha256sum, shasum or md5sum through tr, cut, sed or awk (the "*" that sha256sum prints on Windows breaks it): use `aos check file-hash <file> <hash-file>`' : null);
