// As shim.mjs: stands in front of the Lab's loopback-cli.mjs in the same process, writes each interrupt and each answer to one
// into interrupts.txt, and changes no byte. It also writes when each line passed into frames.jsonl: "in" to the CLI, "out"
// from it. Of a line it keeps only the fields named here, so no text, path or key gets into the record.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { launcher, record, frames } = JSON.parse(readFileSync(process.argv[2], 'utf8')), ids = new Set();
const kept = (f) => ({
    type: f.type, subtype: f.subtype, state: f.state, uuid: f.type === 'user' ? f.uuid : undefined, command_uuid: f.command_uuid,
    request_id: f.request_id ?? f.response?.request_id, request: f.request?.subtype, response: f.response?.subtype,
    cancelled: f.response?.response?.cancelled, still_queued: f.response?.response?.still_queued,
    decision: f.response?.response?.hookSpecificOutput?.permissionDecision ?? f.response?.response?.behavior,
    ...(f.type === 'result' ? { is_error: f.is_error, num_turns: f.num_turns, stop_reason: f.stop_reason, terminal_reason: f.terminal_reason, origin: f.origin?.kind, user_message_uuid: f.user_message_uuid, user_message_uuids: f.user_message_uuids, queued_turn_count: f.queued_turn_count } : {}),
    event: f.type === 'stream_event' ? f.event?.type : undefined,
});
const lines = (who, take) => { let rest = ''; return (chunk) => { const at = Date.now(), parts = (rest + chunk.toString('utf8')).split('\n'); rest = parts.pop(); for (const line of parts) if (line.trim() !== '') { const frame = JSON.parse(line); appendFileSync(frames, JSON.stringify({ at, who, ...kept(frame) }) + '\n'); take(frame); } }; };
const toCli = lines('in', (frame) => { if (frame.type === 'control_request' && frame.request?.subtype === 'interrupt') { ids.add(frame.request_id); appendFileSync(record, 'interrupt\n'); } });
const fromCli = lines('out', (frame) => { if (frame.type === 'control_response' && ids.has(frame.response?.request_id)) appendFileSync(record, 'answer ' + frame.response.subtype + '\n'); });
const emit = process.stdin.emit, write = process.stdout.write;
process.stdin.emit = function (name, ...rest) { if (name === 'data') toCli(rest[0]); return emit.call(this, name, ...rest); };
process.stdout.write = function (chunk, ...rest) { fromCli(chunk); return write.call(this, chunk, ...rest); };
await import(pathToFileURL(launcher).href);
