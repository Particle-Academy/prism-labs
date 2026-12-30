// Rows F for @particle-academy/prism-acp 0.54.0: the REAL Codex CLI behind AcpAgent and CodexDriver, with a scripted model inside
// this file on 127.0.0.1. An own empty CODEX_HOME, no account, no key, no provider call.
//
// F1: /compact and /review are offered and both run. F2 and F3: the model's server goes away during a prompt and during /compact.
// The client gets Codex's own words, each once, then cancels: the turn ends, and the next prompt works. F4: the model refuses a
// request with a text that holds an address with a login. Codex gives up; that notice comes before the answer to session/prompt, and
// neither holds the login. A row whose situation did not come about fails with NOT BROUGHT ABOUT, which says nothing about the package.
//
// EXPECTED, written before the first run on GitHub. 0.54.0: every row green, with both versions of Codex. 0.53.0: every row red,
// because it offers no command with these versions and passes Codex's errors on as unmapped frames only.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const [modulePath, ...codex] = ['LAB_PRISM_ACP_MODULE', 'LAB_CODEX_NEW', 'LAB_CODEX_OLD'].map((name) => { assert.ok(process.env[name], name); return resolve(process.env[name]); });
const { AcpAgent, CodexDriver, JsonRpcPeer } = await import(pathToFileURL(modulePath).href);
const base = mkdtempSync(join(tmpdir(), 'lab-f-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const NOTICE = 'particle.academy/provider_notice', UNMAPPED = 'particle.academy/unmapped_frame';
console.log(`package ${modulePath}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, CODEX_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}
async function until(what, done, state, ms = 90_000) {
    const end = Date.now() + ms;
    while (!done()) { if (Date.now() > end) throw new Error(`NOT BROUGHT ABOUT: waited ${ms / 1000} s for ${what}: ${JSON.stringify(state())}`); await wait(20); }
}

/** mode "answer": every request gets a text. "hang": it is taken and never finished. "refuse": a 400 with a login in its text. */
async function startModel() {
    const model = { mode: 'answer', requests: 0 }, sockets = new Set(); let server, port = 0;
    const handle = async (request, response) => {
        response.on('error', () => {});
        try { for await (const chunk of request) void chunk; } catch { return; }
        if (!request.url.includes('/responses')) { response.writeHead(404); response.end('{}'); return; }
        model.requests += 1;
        if (model.mode === 'refuse') { response.writeHead(400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: { message: 'no such model at HTTPS://USER:LOGIN-SECRET@models.example/v1', type: 'invalid_request_error' } })); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const id = `resp_${model.requests}`, event = (type, data) => { response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`); };
        event('response.created', { response: { id } });
        if (model.mode === 'hang') return;
        event('response.output_item.done', { output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${model.requests}`, content: [{ type: 'output_text', text: 'fine', annotations: [] }] } });
        event('response.completed', { response: { id, usage: { input_tokens: 5, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 6 } } });
        response.end();
    };
    model.up = async () => {
        server = createServer(handle); server.on('connection', (socket) => { sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket)); });
        await new Promise((done, failed) => { server.on('error', failed); server.listen(port, '127.0.0.1', done); }); port = server.address().port;
    };
    model.down = () => { server.close(); for (const socket of sockets) socket.destroy(); };
    await model.up(); model.url = `http://127.0.0.1:${port}/v1`;
    return model;
}

/** One ACP session over a real app-server. */
async function open(binary, model) {
    const root = mkdtempSync(join(base, 'case-')), cwd = join(root, 'ws'), home = join(root, 'home'); mkdirSync(cwd); mkdirSync(home);
    writeFileSync(join(home, 'config.toml'), `model = "local-model"\nmodel_provider = "scripted"\n[model_providers.scripted]\nname = "scripted"\nbase_url = "${model.url}"\nwire_api = "responses"\n[analytics]\nenabled = false\n`);
    const sent = [], problems = [], updates = () => sent.map((frame) => frame.params?.update).filter((update) => update !== undefined);
    let driver, id = 0;
    const peer = new JsonRpcPeer({ send: (frame) => { sent.push(JSON.parse(JSON.stringify(frame))); } });
    new AcpAgent(peer, { driverFactory: (_options, events) => driver = new CodexDriver({ cwd, binary, parentEnv: cleanEnv(home), sandbox: 'read-only', approvalPolicy: 'never' }, { ...events, onProtocolError: (problem) => { problems.push(problem); } }) });
    const session = {
        sent, problems, updates, model,
        /** What Codex said of its errors: as the new notice, or, before 0.54.0, in an unmapped frame. */
        errors: () => updates().map((update) => update._meta?.[NOTICE] ?? (update._meta?.[UNMAPPED]?.frame?.method === 'error' ? { type: 'error', message: update._meta[UNMAPPED].frame.params?.error?.message } : undefined)).filter((one) => one?.type === 'error'),
        notices: () => updates().filter((update) => update._meta?.[NOTICE]?.type === 'error').map((update) => ({ level: update.notice.level, text: update.notice.message, ...update._meta[NOTICE] })),
        ask: (method, params) => { const mine = ++id; void peer.receive({ jsonrpc: '2.0', id: mine, method, params }); return { id: mine, answer: () => sent.find((frame) => frame.id === mine && frame.method === undefined) }; },
        state: () => ({ requests: model.requests, problems, errors: session.errors().map((one) => one.message), answers: sent.filter((frame) => frame.id !== undefined).slice(-3) }),
        prompt: (text) => session.ask('session/prompt', { sessionId: session.id, prompt: [{ type: 'text', text }] }),
        run: async (text) => { const asked = session.prompt(text); await until(`the answer to ${text}`, () => asked.answer() !== undefined, session.state); return asked.answer(); },
        cancel: () => { void peer.receive({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: session.id } }); },
        stop: async () => { const verdict = await driver.stop({ graceMs: 0 }); model.down(); assert.equal(verdict.treeEmpty, true, 'the session left processes behind'); },
    };
    const created = session.ask('session/new', { cwd, mcpServers: [] });
    await until('the session', () => created.answer() !== undefined, session.state);
    session.id = created.answer().result.sessionId; await driver.ready;
    assert.equal((await session.run('hello')).result?.stopReason, 'end_turn', 'NOT BROUGHT ABOUT: a first turn');
    return session;
}

for (const [name, binary] of [['new', codex[0]], ['old', codex[1]]]) {
    test(`F1 ${name}: /compact and /review are offered and run`, async () => {
        const s = await open(binary, await startModel());
        try {
            const menu = s.updates().filter((update) => update.sessionUpdate === 'available_commands_update').at(-1)?.availableCommands;
            assert.deepEqual(menu?.map((one) => one.name), ['compact', 'review']);
            for (const command of ['/compact', '/review', 'and now?']) {
                const before = s.model.requests, answer = await s.run(command);
                assert.equal(answer.result?.stopReason, 'end_turn', `${command}: ${JSON.stringify(answer.error)}`);
                assert.ok(s.model.requests > before, `${command} did not reach the model`);
            }
            assert.deepEqual(s.problems, []);
        } finally { await s.stop(); }
    });
    for (const [row, text] of [['F2', 'the server goes away'], ['F3', '/compact']]) {
        test(`${row} ${name}: the network goes away during ${text === '/compact' ? text : 'a prompt'}, then a cancel, then the next turn`, async () => {
            const s = await open(binary, await startModel());
            try {
                s.model.mode = 'hang'; const before = s.model.requests, asked = s.prompt(text);
                await until('the request or a refusal', () => s.model.requests > before || asked.answer() !== undefined, s.state);
                assert.equal(asked.answer(), undefined, `${text} was refused`);
                s.model.down();
                await until("Codex's next try", () => s.errors().some((one) => /waiting for network|[2-5][/]5/.test(one.message)), s.state);
                await wait(3000);
                const notices = s.notices();
                assert.ok(notices.length > 0, "no notice with Codex's words");
                for (const one of notices) assert.ok(one.willRetry === true && one.level === 'warning' && one.text === one.message && one.turnId && one.threadId, JSON.stringify(one));
                assert.equal(new Set(notices.map((one) => one.message)).size, notices.length, 'the same words twice in one wait');
                const began = performance.now(); s.cancel();
                await until('the end of the cancelled turn', () => asked.answer() !== undefined, s.state, 10_000);
                const took = Math.round(performance.now() - began);
                console.log(`ROW-NOTE ${row} ${name}: ended ${took} ms after the cancel; ${JSON.stringify(notices.map((one) => one.message))}`);
                assert.equal(asked.answer().result?.stopReason, 'cancelled');
                s.model.mode = 'answer'; await s.model.up();
                assert.equal((await s.run('and now?')).result?.stopReason, 'end_turn');
            } finally { await s.stop(); }
        });
    }
    test(`F4 ${name}: Codex gives up: the notice before the answer, both without the login`, async () => {
        const s = await open(binary, await startModel());
        try {
            s.model.mode = 'refuse'; const answer = await s.run('refused');
            assert.ok(answer.error, `NOT BROUGHT ABOUT: ${JSON.stringify(answer)}`);
            await wait(300);
            console.log(`ROW-NOTE F4 ${name}: ${JSON.stringify({ notices: s.notices(), failure: answer.error.data })}`);
            const last = s.sent.findLastIndex((frame) => frame.params?.update?._meta?.[NOTICE]?.willRetry === false);
            assert.ok(last !== -1, 'no notice that Codex has given up');
            assert.ok(last < s.sent.indexOf(answer), 'the notice came after the answer');
            assert.equal(s.sent[last].params.update.notice.level, 'error');
            assert.match(s.sent[last].params.update.notice.message, /models[.]example/);
            assert.doesNotMatch(JSON.stringify(s.sent), /LOGIN-SECRET/);
            s.model.mode = 'answer';
            assert.equal((await s.run('and now?')).result?.stopReason, 'end_turn');
        } finally { await s.stop(); }
    });
}
