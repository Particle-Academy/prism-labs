// D rows: a scripted Claude CLI and a scripted Codex app-server, no model and no account. The first turn runs until the host
// cancels, and then finishes NORMALLY all the same. Every later turn finishes at once.
// Arguments: <config.json> <the agent's own arguments>. config: { agent, order, frames }. `order` says when the turn finishes:
// "before" the answer to the interrupt, "after" it, or, for Codex, "refused": after the interrupt was refused, in the same write.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const { agent, order, frames } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const note = (dir, frame) => appendFileSync(frames, JSON.stringify({ at: Date.now(), dir, frame }) + '\n');
/** One write, with all its frames. */
const say = (...list) => { for (const frame of list) note('out', frame); process.stdout.write(list.map((frame) => JSON.stringify(frame) + '\n').join('')); };
let turns = 0;

const session_id = '00000000-0000-4000-8000-000000000001';
let first;
const result = (uuid) => ({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, stop_reason: 'end_turn', terminal_reason: 'completed', result: 'done', session_id, usage: { input_tokens: 10, output_tokens: 5 }, user_message_uuid: uuid, user_message_uuids: [uuid] });
function claude(frame) {
    if (frame.request?.subtype === 'initialize') {
        say({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { models: [], claude_code_version: '2.1.354' } } });
        say({ type: 'system', subtype: 'init', session_id, tools: [], mcp_servers: [] });
    } else if (frame.type === 'user') {
        turns += 1; say({ type: 'command_lifecycle', command_uuid: frame.uuid, state: 'started' });
        if (turns === 1) first = frame.uuid; else say(result(frame.uuid));
    } else if (frame.request?.subtype === 'interrupt') {
        const receipt = { type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { cancelled: [], still_queued: [] } } };
        for (const one of order === 'before' ? [result(first), receipt] : [receipt, result(first)]) say(one);
    }
}

const threadId = 'thread-scripted';
const completed = (id) => ({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } });
function codex(frame) {
    if (frame.id === undefined || frame.method === undefined) return;
    const answer = (value) => ({ jsonrpc: '2.0', id: frame.id, result: value });
    if (frame.method === 'initialize') say(answer({ userAgent: 'codex_cli_rs/0.163.0 (scripted)' }));
    else if (frame.method === 'thread/start') say(answer({ thread: { id: threadId } }));
    else if (frame.method === 'account/rateLimits/read') say(answer({ ordinaryUsageAllowed: true, rateLimits: { primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: 1_900_000_000 }, secondary: null } }));
    else if (frame.method === 'turn/start') {
        turns += 1; const id = `turn-${turns}`;
        say(answer({ turn: { id } })); say({ jsonrpc: '2.0', method: 'turn/started', params: { threadId, turn: { id } } });
        if (turns > 1) say(completed(id));
    } else if (frame.method === 'turn/interrupt') {
        if (order === 'refused') say({ jsonrpc: '2.0', id: frame.id, error: { code: -32600, message: 'no active turn to interrupt' } }, completed('turn-1'));
        else for (const one of order === 'before' ? [completed('turn-1'), answer({})] : [answer({}), completed('turn-1')]) say(one);
    } else say(answer({}));
}
createInterface({ input: process.stdin }).on('line', (line) => { const frame = JSON.parse(line); note('in', frame); (agent === 'claude' ? claude : codex)(frame); }).on('close', () => process.exit(0));
