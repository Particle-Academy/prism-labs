// Stands in front of the Lab's loopback-cli.mjs in the same process and writes down, unchanged traffic aside, each
// interrupt that goes to the CLI and each answer of the CLI to one. It changes no byte and starts nothing of its own.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { launcher, record } = JSON.parse(readFileSync(process.argv[2], 'utf8')), ids = new Set();
const lines = (take) => { let rest = ''; return (chunk) => { const parts = (rest + chunk.toString('utf8')).split('\n'); rest = parts.pop(); for (const line of parts) if (line.includes('control_')) take(JSON.parse(line)); }; };
const toCli = lines((frame) => { if (frame.type === 'control_request' && frame.request?.subtype === 'interrupt') { ids.add(frame.request_id); appendFileSync(record, 'interrupt\n'); } });
const fromCli = lines((frame) => { if (frame.type === 'control_response' && ids.has(frame.response?.request_id)) appendFileSync(record, 'answer ' + frame.response.subtype + '\n'); });
const emit = process.stdin.emit, write = process.stdout.write;
process.stdin.emit = function (name, ...rest) { if (name === 'data') toCli(rest[0]); return emit.call(this, name, ...rest); };
process.stdout.write = function (chunk, ...rest) { fromCli(chunk); return write.call(this, chunk, ...rest); };
await import(pathToFileURL(launcher).href);
