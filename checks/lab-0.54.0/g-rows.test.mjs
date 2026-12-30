// Rows G for @particle-academy/prism-acp 0.54.0: an ACP client gets each thought chunk of Claude with the display that its own
// frame names, or without the key. The client talks over pipes to an agent process that runs serve(), AcpAgent and ClaudeDriver,
// and the driver starts g-cli.mjs, a scripted CLI. No model, no account, no provider call.
//
// G1: one turn of three responses with words in their thinking: "updates", then another value, then no key. G2 to G4: recorded turns
// of the real CLI, the test fixtures of the prism-acp commit under test. What the client has to get is read from the frames.
//
// First the texts, token estimates and signatures are compared. If they differ, the row fails with NOT BROUGHT ABOUT, which says
// nothing about the display.
//
// EXPECTED, written before the first run on GitHub. 0.54.0: every row green. 0.53.0: every row red, because no chunk has the key.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

const [modulePath, recorded] = ['LAB_PRISM_ACP_MODULE', 'LAB_RECORDED'].map((name) => { assert.ok(process.env[name], name); return resolve(process.env[name]); });
const base = mkdtempSync(join(tmpdir(), 'lab-g-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const META = 'particle.academy/', DISPLAY = `${META}thinking_display`;
console.log(`package ${modulePath}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}

/** One response as the CLI streams it: a thinking block of two chunks and its signature, then a text. */
function response(n, words, display) {
    const top = display === undefined ? {} : { thinking_display: display }, parent_tool_use_id = null;
    const event = (one, more = {}) => ({ type: 'stream_event', parent_tool_use_id, event: one, ...more }), id = `msg_scripted_${n}`;
    return [
        event({ type: 'message_start', message: { id, type: 'message', role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } }, top),
        event({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }, top),
        ...words.map((thinking) => event({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } }, top)),
        event({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: `signature-${n}` } }),
        { type: 'assistant', parent_tool_use_id, message: { id, role: 'assistant', content: [{ type: 'thinking', thinking: words.join(''), signature: `signature-${n}` }], usage: { input_tokens: 10, output_tokens: 1 } }, ...top },
        event({ type: 'content_block_stop', index: 0 }),
        event({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }),
        event({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: `answer ${n}. ` } }),
        event({ type: 'content_block_stop', index: 1 }),
        event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }), event({ type: 'message_stop' }),
    ];
}
const scripted = [
    ...response(1, ['first ', 'thought'], 'updates'), ...response(2, ['second ', 'thought'], 'another value'), ...response(3, ['third ', 'thought']),
    { type: 'result', subtype: 'success', is_error: false, num_turns: 1, stop_reason: 'end_turn', terminal_reason: 'completed', result: 'done', usage: { input_tokens: 10, output_tokens: 5 } },
].map((frame) => JSON.stringify(frame)).join('\n');
const fixture = (name) => readFileSync(join(recorded, `claude-${name}-turn.ndjson`), 'utf8');

for (const [row, what, turn, displays] of [
    ['G1', 'three responses, two values and no key', scripted, ['updates', 'updates', null, 'another value', 'another value', null, null, null, null]],
    ['G2', 'a recorded turn with a tool', fixture('tool')], ['G3', 'a recorded turn with a subagent', fixture('subagent')], ['G4', 'a recorded turn with a subagent and its tools', fixture('subagent-tools')],
]) {
    test(`${row}: ${what}`, async () => {
        const root = mkdtempSync(join(base, 'case-')), cwd = join(root, 'ws'), home = join(root, 'home'), config = join(root, 'config.json'), file = join(root, 'turn.ndjson');
        mkdirSync(cwd); mkdirSync(home); writeFileSync(file, turn); writeFileSync(config, JSON.stringify({ turn: file }));
        // What the frames say, chunk by chunk.
        const wanted = turn.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line)).filter(({ event }) => ['thinking_delta', 'signature_delta'].includes(event?.delta?.type))
            .map(({ event: { delta }, thinking_display }) => ({ text: delta.thinking ?? '', estimate: delta.estimated_tokens ?? null, signature: delta.signature ?? null, display: thinking_display ?? null }));

        const loaded = process.env.G_LOADED === undefined ? [] : ['--import', new URL('./loaded.mjs', import.meta.url).href];
        const agent = spawn(process.execPath, [...loaded, resolve(import.meta.dirname, 'g-host.mjs'), modulePath, config, home], { cwd, env: { ...cleanEnv(home), ...(loaded.length > 0 ? { LOADED_LOG: process.env.G_LOADED } : {}) }, stdio: 'pipe', windowsHide: true });
        const got = []; let rest = '', errors = '', code;
        agent.stdout.on('data', (chunk) => { const lines = (rest + chunk).split('\n'); rest = lines.pop(); got.push(...lines.filter(Boolean).map((line) => JSON.parse(line))); });
        agent.stderr.on('data', (chunk) => { errors += chunk; }); agent.stdin.on('error', () => {});
        agent.on('close', (exit, signal) => { code = signal ?? exit; });
        const until = async (for_, done) => { const end = Date.now() + 40_000; while (!done()) { if (Date.now() > end || code !== undefined) throw new Error(`NOT BROUGHT ABOUT: ${for_}: ${JSON.stringify({ code, errors: errors.slice(-2000), kinds: got.map((one) => one.params?.update?.sessionUpdate ?? one.error ?? one.id) })}`); await wait(20); } };
        const say = (id, method, params) => agent.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'), answer = (id) => got.find((one) => one.id === id && one.method === undefined);
        try {
            say(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} }); say(2, 'session/new', { cwd, mcpServers: [] });
            await until('the session', () => answer(2)?.result !== undefined);
            const { sessionId } = answer(2).result;
            say(3, 'session/prompt', { sessionId, prompt: [{ type: 'text', text: 'go' }] });
            await until('the answer to the prompt', () => answer(3) !== undefined);
            assert.equal(answer(3).result?.stopReason, 'end_turn', `NOT BROUGHT ABOUT: ${JSON.stringify(answer(3).error)}`);

            const updates = got.filter((one) => one.method === 'session/update' && one.params.sessionId === sessionId).map((one) => one.params.update);
            const thoughts = updates.filter((update) => update.sessionUpdate === 'agent_thought_chunk').map((update) => ({
                text: update.content.text, estimate: update._meta?.[`${META}thinking_tokens_estimate`] ?? null, signature: update._meta?.[`${META}thinking_signature`] ?? null,
                display: update._meta !== undefined && DISPLAY in update._meta ? update._meta[DISPLAY] : null,
            }));
            const without = (list) => list.map(({ display, ...one }) => one), shown = thoughts.map((one) => one.display);
            console.log(`ROW-NOTE ${row}: ${JSON.stringify({ texts: thoughts.map((one) => one.text), displays: shown })}`);
            assert.ok(wanted.length > 0 && wanted.some((one) => one.display !== null), 'NOT BROUGHT ABOUT: the frames name no display');
            if (displays !== undefined) assert.deepEqual(wanted.map((one) => one.display), displays, 'NOT BROUGHT ABOUT: the script says something else than the row');
            assert.deepEqual(without(thoughts), without(wanted), 'NOT BROUGHT ABOUT: the client got other thoughts than the frames hold');
            assert.ok(shown.some((one) => one !== null), 'no thought chunk names its display');
            assert.deepEqual(shown, wanted.map((one) => one.display), 'a thought chunk names another display than its own frame');
            assert.deepEqual(updates.filter((update) => update.sessionUpdate !== 'agent_thought_chunk' && JSON.stringify(update).includes(DISPLAY)), [], 'an update that is no thought names a display');
            agent.stdin.end();
            const end = Date.now() + 30_000; while (code === undefined && Date.now() < end) await wait(20);
            assert.equal(code, 0, errors);
        } finally { agent.kill(); }
    });
}
