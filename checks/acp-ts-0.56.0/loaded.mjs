// Preloaded: writes down the path and sha256 of every module the measured process loads from files.
import { registerHooks } from 'node:module'; import { createHash } from 'node:crypto'; import { appendFileSync, readFileSync } from 'node:fs'; import { fileURLToPath } from 'node:url'; import { sep } from 'node:path';
const out = process.env.LOADED_LOG; delete process.env.LOADED_LOG;
registerHooks({ load(url, context, next) { const r = next(url, context); if (url.startsWith('file:')) { const p = fileURLToPath(url); appendFileSync(out, createHash('sha256').update(r.source ?? readFileSync(p)).digest('hex') + ' ' + p.split(sep).join('/') + '\n'); } return r; } });
