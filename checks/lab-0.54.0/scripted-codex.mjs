// Rows E5: a scripted Codex app-server, no model and no account. It starts a compaction in the first turn. Arguments:
// <config.json>. config: { order }: "completes", "cut" (Codex ends the turn as interrupted by itself), "cancelled" (after our
// interrupt) or "refused" (it refuses our interrupt, and the turn then ends as interrupted all the same).
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const { order } = JSON.parse(readFileSync(process.argv[2], 'utf8')), threadId = 'thread-scripted', turnId = 'turn-1';
const say = (...list) => process.stdout.write(list.map((frame) => JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n').join(''));
const item = (method) => ({ method, params: { threadId, turnId, item: { type: 'contextCompaction', id: 'compaction-of-codex' } } });
const ended = (status) => ({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status } } });
createInterface({ input: process.stdin }).on('line', (line) => {
    const frame = JSON.parse(line); if (frame.id === undefined || frame.method === undefined) return;
    const answer = (result) => ({ id: frame.id, result });
    if (frame.method === 'initialize') say(answer({ userAgent: 'codex_cli_rs/0.163.0 (scripted)' }));
    else if (frame.method === 'thread/start') say(answer({ thread: { id: threadId } }));
    else if (frame.method === 'account/rateLimits/read') say(answer({ ordinaryUsageAllowed: true, rateLimits: { primary: { usedPercent: 1, windowDurationMins: 300, resetsAt: 1_900_000_000 }, secondary: null } }));
    else if (frame.method === 'turn/start') {
        say(answer({ turn: { id: turnId } }), { method: 'turn/started', params: { threadId, turn: { id: turnId } } }, item('item/started'));
        if (order === 'completes') say(item('item/completed'), ended('completed'));
        if (order === 'cut') say(ended('interrupted'));
    } else if (frame.method === 'turn/interrupt') say(order === 'refused' ? { id: frame.id, error: { code: -32600, message: 'no active turn to interrupt' } } : answer({}), ended('interrupted'));
    else say(answer({}));
}).on('close', () => process.exit(0));
