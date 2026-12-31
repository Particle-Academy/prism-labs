// Stands in front of the Lab's loopback-cli.mjs in the same process and writes down every line that goes to the CLI
// ("in") and every line the CLI writes ("out"), in the order in which they pass. It changes no byte.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { launcher, frames } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const lines = (dir) => { let rest = ''; return (chunk) => { const parts = (rest + chunk.toString('utf8')).split('\n'); rest = parts.pop(); for (const line of parts) if (line.trim() !== '') appendFileSync(frames, JSON.stringify({ at: Date.now(), dir, line }) + '\n'); }; };
const toCli = lines('in'), fromCli = lines('out'), emit = process.stdin.emit, write = process.stdout.write;
process.stdin.emit = function (name, ...rest) { if (name === 'data') toCli(rest[0]); return emit.call(this, name, ...rest); };
process.stdout.write = function (chunk, ...rest) { fromCli(chunk); return write.call(this, chunk, ...rest); };
await import(pathToFileURL(launcher).href);
