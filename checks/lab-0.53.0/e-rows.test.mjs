// Rows E for @particle-academy/prism-acp 0.53.0: a client sees when a compaction starts, and each start gets exactly one end.
// E1 to E4 and E6: the REAL Claude CLI does /compact with a model inside this file on 127.0.0.1. E5: scripted-codex.mjs.
//
// The model holds back its answer to the compaction until the host has the start, so a start that is only reported at the end
// cannot pass. A row whose situation did not come about fails with NOT BROUGHT ABOUT, which says nothing about the package.
//
// EXPECTED, written before the first run. 0.53.0: every row green. 0.51.0: E1 to E4 and E6 capable red, because no start comes, and
// E5 red, because its updates carry no compactionId and a cut one gets no end; E6 plain green.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const [modulePath, realCli, lab, framesDir] = ['LAB_PRISM_ACP_MODULE', 'LAB_CLAUDE_CLI', 'LAB_ROOT', 'FRAMES_DIR'].map((name) => { assert.ok(process.env[name], name); return resolve(process.env[name]); });
const launcher = join(lab, 'tests', 'fixtures', 'claude-permission', 'loopback-cli.mjs');
const { ClaudeDriver, CodexDriver } = await import(pathToFileURL(modulePath).href);
mkdirSync(framesDir, { recursive: true });
const base = mkdtempSync(join(tmpdir(), 'lab-e-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const token = () => randomBytes(6).toString('hex');
const SECRET = 'text-of-the-api-that-no-update-may-hold';
console.log(`package ${modulePath}\ncli ${realCli}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, CODEX_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}
async function until(what, done, state = () => null, ms = 60_000) {
    const end = Date.now() + ms;
    while (!done()) { if (Date.now() > end) throw new Error(`NOT BROUGHT ABOUT: waited ${ms / 1000} s for ${what}: ${JSON.stringify(state())}`); await wait(20); }
}

/** Every prompt gets a text. The request that makes the summary waits for `release(how)`: "summary" or "refuse" (400). */
async function startModel() {
    const seen = { prompts: 0, compactions: 0, refused: 0 }; let release; const how = new Promise((done) => { release = done; });
    const server = createServer(async (request, response) => {
        response.on('error', () => {});
        let raw = '';
        try { for await (const chunk of request) raw += chunk; } catch { return; }
        if (!request.url.includes('/messages') || request.url.includes('count_tokens')) { response.writeHead(404); response.end('{}'); return; }
        const body = JSON.parse(raw), compaction = JSON.stringify(body.messages).includes('create a detailed summary of');
        let answer = 'done';
        if (compaction) {
            seen.compactions += 1;
            if (await how === 'refuse') { seen.refused += 1; response.writeHead(400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: SECRET } })); return; }
            answer = '<analysis>short</analysis><summary>The user said hello twice.</summary>';
        } else if ((body.tools ?? []).length > 0) seen.prompts += 1;
        const message = { id: `msg_${token()}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
        if (!body.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ...message, content: [{ type: 'text', text: answer }], stop_reason: 'end_turn' })); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const event = (type, data) => { if (!response.destroyed) response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`); };
        event('message_start', { message });
        event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: answer } });
        event('content_block_stop', { index: 0 });
        event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
        event('message_stop', {}); response.end();
    });
    server.on('connect', (_request, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
    await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
    return { seen, release, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
/** The folders and the config of one session with the real CLI. */
function place(model) {
    const root = mkdtempSync(join(base, 'case-')), cwd = join(root, 'ws'), home = join(root, 'home'), config = join(root, 'config.json'), frames = join(root, 'frames.jsonl'), key = `lab-fixture-${token()}`;
    mkdirSync(cwd); mkdirSync(home); writeFileSync(config, JSON.stringify({ cli: realCli, modelUrl: model.url, key, alwaysYes: false, launcher, frames }));
    return { cwd, home, config, key, frames };
}
/** What the CLI said about compactions, with no id and only a short code of an error. */
function statuses(file) {
    return (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []).map((line) => JSON.parse(line)).filter(({ dir }) => dir === 'out').map(({ line }) => JSON.parse(line))
        .filter((frame) => frame.type === 'result' || ['status', 'compact_boundary'].includes(frame.subtype))
        .map((frame) => ({ type: frame.type, subtype: frame.subtype, status: frame.status, compact_result: frame.compact_result, compact_error: frame.compact_error === undefined ? undefined : /^[a-z0-9_]{1,64}$/.test(frame.compact_error) ? frame.compact_error : `<text ${String(frame.compact_error).length}>`, trigger: frame.compact_metadata?.trigger }));
}
const isCompaction = (update) => update.sessionUpdate === 'compaction_update', META = 'particle.academy/';

for (const [row, how, last, turn] of [['E1', 'the model answers', 'completed', 'end'], ['E2', 'the host cancels', 'cancelled', 'cancelled'], ['E3', 'the API refuses it', 'failed', 'end'], ['E4', 'the host kills the session', 'failed', 'end']]) {
    test(`${row}: /compact, and ${how}: ${last}`, async () => {
        const model = await startModel(), at = place(model), log = [], problems = [], updates = [];
        const driver = new ClaudeDriver({
            cwd: at.cwd, binary: process.execPath, binaryArgs: [resolve(import.meta.dirname, 'shim-frames.mjs'), at.config], parentEnv: cleanEnv(at.home),
            credentials: { mode: 'apiKey', apiKey: at.key, home: at.home }, model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions',
        }, {
            onProtocolError: (reason) => { problems.push(reason); }, onExit: () => { log.push('exit'); }, onTurnEnd: ({ stopReason }) => { log.push(stopReason === 'cancelled' ? 'turn cancelled' : 'turn end'); },
            onUpdate: (update) => { if (isCompaction(update)) { updates.push(update); log.push(update.status); } else if (update._meta?.[`${META}compaction`] !== undefined) log.push('notice'); },
        });
        const state = () => ({ log, problems, seen: model.seen, statuses: statuses(at.frames) });
        try {
            driver.start();
            for (const n of [1, 2]) { driver.prompt(`hello ${n}`); await until(`the end of prompt ${n}`, () => log.length === n, state); }
            log.length = 0;
            driver.prompt('/compact');
            await until('the compaction at the model', () => model.seen.compactions > 0, state);
            await wait(500);
            assert.deepEqual(log, ['in_progress'], 'the start has to be there while the compaction runs');
            if (row === 'E1') model.release('summary'); else if (row === 'E2') await driver.cancel(); else if (row === 'E3') model.release('refuse'); else driver.kill();
            await until('the end', () => log.includes('exit') || log.some((one) => one.startsWith('turn')), state);
            await wait(500);
            console.log(`ROW-NOTE ${row}: ${JSON.stringify({ ...state(), end: updates.at(-1)?._meta })}`);
            const ends = { E1: ['in_progress', 'completed', 'notice', 'turn end'], E2: ['in_progress', 'cancelled', 'turn cancelled'], E3: ['in_progress', 'failed', 'turn end'] }[row];
            if (row === 'E4') assert.deepEqual([log.slice(0, 2), log.filter((one) => one === 'exit').length, updates.length], [['in_progress', 'failed'], 1, 2]);
            else assert.deepEqual(log, ends);
            assert.match(updates[0].compactionId, /./);
            assert.equal(updates[1].compactionId, updates[0].compactionId);
            assert.equal(updates[1]._meta?.[`${META}compaction_trigger`], row === 'E1' ? 'manual' : undefined);
            assert.ok(!JSON.stringify(updates).includes(SECRET), 'an update holds the text of the API');
            assert.deepEqual(problems, []);
        } finally {
            const verdict = await driver.stop({ graceMs: 0 });
            writeFileSync(join(framesDir, `${row}.jsonl`), statuses(at.frames).map((one) => JSON.stringify(one) + '\n').join(''));
            model.close();
            assert.equal(verdict.treeEmpty, true, 'the session left processes behind');
        }
    });
}

for (const [row, order, expected] of [
    ['E5 completes', 'completes', ['in_progress', 'completed', 'turn end_turn']], ['E5 cut', 'cut', ['in_progress', 'failed', 'turn cancelled']],
    ['E5 cancelled', 'cancelled', ['in_progress', 'cancelled', 'turn cancelled']], ['E5 refused', 'refused', ['in_progress', 'failed', 'turn cancelled']],
]) {
    test(`${row}: a compaction of Codex, scripted`, async () => {
        const root = mkdtempSync(join(base, 'case-')), config = join(root, 'config.json'), log = [], ids = []; writeFileSync(config, JSON.stringify({ order }));
        const driver = new CodexDriver({ cwd: root, binary: process.execPath, binaryArgs: [resolve(import.meta.dirname, 'scripted-codex.mjs'), config], parentEnv: cleanEnv(root) }, {
            onUpdate: (update) => { if (isCompaction(update)) { log.push(update.status); ids.push(update.compactionId); } }, onTurnEnd: ({ stopReason }) => { log.push(`turn ${stopReason}`); },
        });
        try {
            driver.start(); driver.prompt('go');
            await until('the start of the compaction', () => log.includes('in_progress'), () => log);
            if (order === 'cancelled' || order === 'refused') await driver.cancel().catch(() => {});
            await until('the end of the turn', () => log.some((one) => one.startsWith('turn')), () => log);
            await wait(200);
            assert.deepEqual(log, expected);
            assert.deepEqual(ids, ['compaction-of-codex', 'compaction-of-codex']);
        } finally { await driver.stop({ graceMs: 0 }); }
    });
}

for (const [row, capable] of [['E6 capable', true], ['E6 plain', false]]) {
    test(`${row}: a client ${capable ? 'that asked for compactions' : 'that did not ask for them'} disconnects while Claude compacts`, async () => {
        const model = await startModel(), at = place(model), got = []; let rest = '', errors = '', code;
        const agent = spawn(process.execPath, [resolve(import.meta.dirname, 'e-host.mjs'), modulePath, at.config, at.home], { cwd: at.cwd, env: cleanEnv(at.home), stdio: 'pipe', windowsHide: true });
        agent.stdout.on('data', (chunk) => { const lines = (rest + chunk).split('\n'); rest = lines.pop(); got.push(...lines.filter(Boolean).map((line) => JSON.parse(line))); });
        agent.stderr.on('data', (chunk) => { errors += chunk; }); agent.stdin.on('error', () => {});
        agent.on('close', (exit, signal) => { code = signal ?? exit; });
        const state = () => ({ code, errors: errors.slice(-2000), kinds: got.map((one) => one.params?.update?.sessionUpdate ?? one.error ?? one.id), seen: model.seen });
        const say = (id, method, params) => agent.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'), answer = (id) => got.find((one) => one.id === id && one.method === undefined);
        const shown = () => got.map((one) => one.params?.update).filter((update) => update !== undefined && isCompaction(update)).map((update) => update.status);
        try {
            say(1, 'initialize', { protocolVersion: 1, clientCapabilities: capable ? { session: { compaction: {} } } : {} });
            say(2, 'session/new', { cwd: at.cwd, mcpServers: [] });
            await until('the session', () => answer(2)?.result !== undefined, state);
            const { sessionId } = answer(2).result, prompt = (id, text) => say(id, 'session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
            for (const id of [3, 4]) { prompt(id, `hello ${id}`); await until(`the answer to prompt ${id}`, () => answer(id) !== undefined, state); }
            prompt(5, '/compact');
            await until('the compaction at the model', () => model.seen.compactions > 0, state);
            await wait(500);
            assert.deepEqual(shown(), capable ? ['in_progress'] : [], 'what the client was shown while the compaction runs');
            agent.stdin.end();
            await until('the end of the agent', () => code !== undefined, state, 30_000);
            console.log(`ROW-NOTE ${row}: ${JSON.stringify(state())}`);
            assert.equal(code, 0, errors);
            assert.equal(errors.split('agent ended').length, 2, errors);
            assert.doesNotMatch(errors, /disconnected|Error/);
            assert.equal(shown().length, capable ? 1 : 0);
        } finally { agent.kill(); model.close(); }
    });
}
