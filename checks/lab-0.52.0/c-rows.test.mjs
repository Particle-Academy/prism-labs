// Rows C for @particle-academy/prism-acp 0.52.0: prompts and cancels while a turn runs that the CLI started itself for a
// finished background task. C1 to C4: the REAL Claude CLI with a model inside this file on 127.0.0.1. C5: scripted-cli.mjs.
//
// Each row first proves from the recorded lines and the model's requests that its situation really came about. If not, it
// fails with NOT BROUGHT ABOUT, which says nothing about the package. The rest is a comparison with what the driver
// reported. FRAMES_DIR gets the recorded frames with every id and text replaced.
//
// EXPECTED, written before the first run. 0.52.0: every row green. 0.51.0: C5 red with STAYS OPEN; the rest is recorded.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const [modulePath, realCli, lab, framesDir] = ['LAB_PRISM_ACP_MODULE', 'LAB_CLAUDE_CLI', 'LAB_ROOT', 'FRAMES_DIR'].map((name) => { assert.ok(process.env[name], name); return resolve(process.env[name]); });
const launcher = join(lab, 'tests', 'fixtures', 'claude-permission', 'loopback-cli.mjs');
const { ClaudeDriver } = await import(pathToFileURL(modulePath).href);
mkdirSync(framesDir, { recursive: true });
const base = mkdtempSync(join(tmpdir(), 'lab-c-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const token = () => randomBytes(6).toString('hex');
const never = new Promise(() => {});
const brought = (ok, what) => assert.ok(ok, `NOT BROUGHT ABOUT: ${what}`);
console.log(`package ${modulePath}\ncli ${realCli}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}

/** `handler(request, out)` answers one request that has tools: out.say(text), out.call(name, input); then it returns. */
async function startModel(handler) {
    const seen = { requests: [], ran: [], gates: [] }, open = new Map();
    const server = createServer(async (request, response) => {
        response.on('error', () => {});
        let raw = '';
        try { for await (const chunk of request) raw += chunk; } catch { return; }
        if (request.url.startsWith('/ran/')) { seen.ran.push(request.url.slice(5)); response.end('ok'); return; }
        // A background command waits here until the row lets it finish.
        if (request.url.startsWith('/gate/')) { seen.gates.push(request.url.slice(6)); open.set(request.url.slice(6), response); return; }
        if (!request.url.includes('/messages') || request.url.includes('count_tokens')) { response.writeHead(404); response.end('{}'); return; }
        const body = JSON.parse(raw), text = JSON.stringify(body.messages), tools = (body.tools ?? []).length > 0;
        const message = { id: `msg_${token()}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
        if (!body.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' })); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const event = (type, data) => { if (!response.destroyed) response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`); };
        event('message_start', { message });
        let index = 0, called = false;
        const block = (start, delta) => { event('content_block_start', { index, content_block: start }); event('content_block_delta', { index, delta }); event('content_block_stop', { index }); index += 1; };
        const out = {
            say: (value) => block({ type: 'text', text: '' }, { type: 'text_delta', text: value }),
            call: (name, input) => { called = true; block({ type: 'tool_use', id: `toolu_${token()}`, name, input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify(input) }); },
        };
        if (tools) {
            const last = (what) => text.lastIndexOf(what);
            const info = { name: [...text.matchAll(/PROMPT-(\w+)/g)].at(-1)?.[1] ?? null, notice: last('<task-notification') > -1, helper: !text.includes('PROMPT-') && text.includes('helper-work'), afterTool: last('"tool_result"') > Math.max(last('PROMPT-'), last('<task-notification')) };
            seen.requests.push(info);
            await handler(info, out);
        } else out.say('done');
        event('message_delta', { delta: { stop_reason: called ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
        event('message_stop', {});
        response.end();
    });
    server.on('connect', (_request, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
    await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
    return { seen, url: `http://127.0.0.1:${server.address().port}`, release: (id) => open.get(id)?.end('ok'), close: () => { server.closeAllConnections(); server.close(); } };
}

/** The recorded lines without any id or text: ids get a name each, texts their length. */
function sanitized(rows, prompts) {
    const names = new Map([...prompts].map(([name, id]) => [id, `prompt-${name}`]));
    const KEEP = new Set(['type', 'subtype', 'state', 'kind', 'producer', 'role', 'status', 'stop_reason', 'terminal_reason', 'claude_code_version', 'behavior', 'permissionMode']);
    const isId = (key, value) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value) || /(^|_)u?u?ids?$|Ids?$/.test(key);
    const clean = (value, key) => {
        if (typeof value === 'string') {
            if (isId(key, value)) { if (!names.has(value)) names.set(value, `id-${names.size + 1}`); return names.get(value); }
            return KEEP.has(key) && /^[\w.:-]{0,60}$/.test(value) ? value : `<text ${value.length}>`;
        }
        if (Array.isArray(value)) return value.length > 6 ? `<list ${value.length}>` : value.map((one) => clean(one, key));
        if (value !== null && typeof value === 'object') return Object.keys(value).length > 60 ? '<object>' : Object.fromEntries(Object.entries(value).map(([name, one]) => [names.get(name) ?? name, clean(one, name)]));
        return value;
    };
    // The answer to `initialize` and system/init list what the CLI offers; only their kind matters here.
    return rows.map(({ at, dir, frame }) => {
        const short = frame.type === 'system' && frame.subtype === 'init' ? { type: 'system', subtype: 'init', session_id: frame.session_id, claude_code_version: frame.claude_code_version }
            : frame.request?.subtype === 'initialize' ? { type: frame.type, request_id: frame.request_id, request: { subtype: 'initialize' } }
            : frame.response?.response?.models !== undefined ? { type: frame.type, response: { subtype: frame.response.subtype, request_id: frame.response.request_id } } : frame;
        return { ms: at - rows[0].at, dir, frame: clean(short, '') };
    });
}

/** A workspace with the two commands, a model and any number of sessions in it. */
async function stage(row, handler, scripted = false) {
    const root = mkdtempSync(join(base, 'case-')), cwd = join(root, 'ws'), home = join(root, 'home'); mkdirSync(cwd); mkdirSync(home);
    const model = await startModel(handler), sessions = [];
    const get = (path) => `require('http').get(${JSON.stringify(`${model.url}/${path}/`)} + process.argv[2], (r) => { r.resume(); r.on('end', () => console.log('TOOL-OUTPUT')); });\n`;
    writeFileSync(join(cwd, 'mark.cjs'), get('ran')); writeFileSync(join(cwd, 'gate.cjs'), get('gate'));
    const until = async (what, done, ms = 60_000) => {
        const end = Date.now() + ms;
        while (!done()) { if (Date.now() > end) throw new Error(`NOT BROUGHT ABOUT: waited ${ms / 1000} s for ${what}: ${JSON.stringify({ requests: model.seen.requests, sessions: sessions.map((s) => [s.ends(), s.problems]) })}`); await wait(20); }
    };
    const open = (resume) => {
        const n = sessions.length + 1, frames = join(root, `frames-${n}.jsonl`), config = join(root, `config-${n}.json`), key = `lab-fixture-${token()}`;
        writeFileSync(config, JSON.stringify({ cli: realCli, modelUrl: model.url, key, alwaysYes: false, launcher, frames }));
        const log = [], problems = [], prompts = new Map();
        const driver = new ClaudeDriver({
            cwd, binary: process.execPath, binaryArgs: [resolve(import.meta.dirname, scripted ? 'scripted-cli.mjs' : 'shim-frames.mjs'), config], parentEnv: cleanEnv(home),
            credentials: { mode: 'apiKey', apiKey: key, home }, model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions', ...(resume === undefined ? {} : { resumeSessionId: resume }),
        }, {
            onProtocolError: (reason) => { problems.push(reason); }, onExit: () => { log.push({ at: Date.now(), exit: true }); },
            onTurnEnd: (outcome) => { log.push({ at: Date.now(), end: outcome }); },
            onUpdate: (update) => { if (update.sessionUpdate === 'agent_message_chunk') log.push({ at: Date.now(), text: update.content?.text ?? '' }); },
        });
        const s = {
            driver, log, problems, prompts,
            prompt: (name) => { const id = driver.prompt(`Do it. PROMPT-${name}`); prompts.set(name, id); return id; },
            raw: () => (existsSync(frames) ? readFileSync(frames, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line)).map(({ at, dir, line }) => ({ at, dir, frame: JSON.parse(line) })) : []),
            shown: () => log.map((one) => one.text ?? '').join(''),
            nameOf: (id) => [...prompts].find(([, own]) => own === id)?.[0] ?? null,
            endsOf: (name) => log.filter((one) => one.end?.turnId === prompts.get(name) && prompts.has(name)),
            /** Every end in order: "first:end_turn", "unsolicited:cancelled", and "+folded" where foldedInto is set. */
            ends: () => log.filter((one) => one.end !== undefined || one.exit).map(({ end }) => (end === undefined ? 'exit' : `${end.unsolicited ? 'unsolicited' : s.nameOf(end.turnId) ?? 'unknown'}:${end.stopReason}${end.isError ? '!' : ''}${end.foldedInto === undefined ? '' : '+folded'}`)),
            /** Where in the recorded lines the prompt went to the CLI, and where the first background result came. */
            written: (name) => s.raw().findIndex(({ dir, frame }) => dir === 'in' && frame.type === 'user' && frame.uuid === prompts.get(name)),
            backgroundResults: () => s.raw().flatMap(({ frame }, i) => (frame.type === 'result' && frame.origin?.kind === 'task-notification' ? [i] : [])),
        };
        sessions.push(s);
        driver.start();
        return s;
    };
    const close = async () => {
        for (const [i, s] of sessions.entries()) {
            const verdict = await s.driver.stop({ graceMs: 0 }), raw = s.raw();
            const file = `${row.replaceAll(' ', '-')}${sessions.length > 1 ? `-session-${i + 1}` : ''}`;
            const rows = sanitized(raw, s.prompts);
            writeFileSync(join(framesDir, `${file}.jsonl`), rows.map((one) => JSON.stringify(one) + '\n').join(''));
            const order = rows.filter(({ frame }) => ['result', 'command_lifecycle', 'user'].includes(frame.type) || ['interrupt'].includes(frame.request?.subtype) || frame.response?.response?.cancelled !== undefined).map(({ ms, dir, frame }) => `${ms}ms ${dir} ${frame.type}${frame.state ? ` ${frame.state} ${frame.command_uuid}` : ''}${frame.type === 'result' ? ` ${frame.subtype} origin=${frame.origin?.kind ?? '-'} turns=${frame.num_turns} for=${frame.user_message_uuid ?? '-'} list=${JSON.stringify(frame.user_message_uuids ?? null)} ${frame.terminal_reason ?? ''}` : ''}${frame.type === 'user' && dir === 'in' ? ` ${frame.uuid}` : ''}`);
            console.log(`FRAMES ${file}\n  ${order.join('\n  ')}\nENDS ${file} ${JSON.stringify({ ends: s.ends(), problems: s.problems, treeEmpty: verdict?.treeEmpty })}`);
        }
        console.log(`REQUESTS ${row} ${JSON.stringify(model.seen)}`);
        model.close();
    };
    return { model, open, until, close };
}

/** Gives the first prompt a background command and brings the session to the CLI's own turn after it has finished. */
function background(turn) {
    const gate = token(), state = { begun: false };
    const handler = async (request, out) => {
        if (!request.notice) { if (request.afterTool) out.say('ANSWER-first'); else if (request.name === 'first') out.call('Bash', { command: `node gate.cjs ${gate}`, description: 'background work', run_in_background: true }); else out.say(`ANSWER-${request.name}`); return; }
        if (!state.begun) { state.begun = true; await turn.begin(out); return; }
        await (turn.next ?? ((next, answer) => answer.say(`ANSWER-${next.name}`)))(request, out);
    };
    const start = async (stage) => {
        const s = stage.open(); state.session = s;
        s.prompt('first');
        await stage.until('the end of the first prompt', () => s.endsOf('first').length > 0);
        await stage.until('the background command', () => stage.model.seen.gates.includes(gate));
        assert.deepEqual(s.ends(), ['first:end_turn'], 'the first prompt');
        stage.model.release(gate);
        await stage.until('the turn of the background task', () => state.begun);
        return s;
    };
    return { handler, start, state };
}
/** Writes the prompt now and comes back when the CLI has had it for a moment. */
async function writeSecond(at, s) { s.prompt('second'); await at.until('the prompt on its way to the CLI', () => s.written('second') > -1); await wait(700); }

for (const [row, tool] of [['C1', true], ['C2', false]]) for (const moment of ['late', 'early']) {
    test(`${row} ${moment}: a prompt written ${moment === 'late' ? 'at the first output' : 'before any output'} of a background turn that ${tool ? 'then makes another request' : 'is text only'}`, async () => {
        const mark = token(); let at, outputFirst = null;
        const turn = background({
            begin: async (out) => {
                const s = turn.state.session, shown = () => s.shown().includes('BG-OUT');
                if (moment === 'late') { out.say('BG-OUT'); await at.until('the output of the background turn', shown); }
                outputFirst = shown();
                await writeSecond(at, s);
                if (moment === 'early') { out.say('BG-OUT'); await at.until('the output of the background turn', shown); }
                if (tool) out.call('Bash', { command: `node mark.cjs ${mark}`, description: 'mark' });
            },
        });
        at = await stage(`${row} ${moment}`, turn.handler);
        try {
            const s = await turn.start(at);
            await at.until('the end of the second prompt', () => s.endsOf('second').length > 0 || s.log.some((one) => one.exit));
            await wait(2_000);
            const [result] = s.backgroundResults();
            brought(result !== undefined, 'the CLI marked no result as that of a background task');
            brought(s.written('second') < result, 'the prompt was written after the background turn');
            brought(outputFirst === (moment === 'late'), 'the prompt was not written at the moment this row is about');
            brought(at.model.seen.ran.includes(mark) === tool, 'the further call of the background turn');
            assert.deepEqual(s.ends(), tool ? ['first:end_turn', 'second:end_turn'] : ['first:end_turn', 'unsolicited:end_turn', 'second:end_turn']);
            assert.ok(s.shown().includes('ANSWER-second'), 'the answer to the prompt was not shown');
            assert.deepEqual(s.problems, []);
        } finally { await at.close(); }
    });
}

for (const how of ['waiting', 'taken in']) {
    test(`C3 ${how}: cancel while a background turn runs and a prompt ${how === 'waiting' ? 'waits' : 'was taken into it'}`, async () => {
        const mark = token(); let at, ready = false, held = false;
        const turn = background({
            begin: async (out) => {
                out.say('BG-OUT'); await at.until('the output of the background turn', () => turn.state.session.shown().includes('BG-OUT'));
                await writeSecond(at, turn.state.session);
                if (how === 'waiting') { ready = true; await never; }
                out.call('Bash', { command: `node mark.cjs ${mark}`, description: 'mark' });
            },
            next: async (request, out) => {
                if (how === 'taken in' && !held) { held = true; if (request.name === 'second') { out.say('BG-MORE'); ready = true; } else ready = 'without'; await never; }
                out.say(`ANSWER-${request.name}`);
            },
        });
        at = await stage(`C3 ${how}`, turn.handler);
        try {
            const s = await turn.start(at);
            await at.until('the moment for the cancel', () => ready !== false);
            await wait(300);
            brought(ready === true, 'the further request of the background turn did not hold the prompt');
            brought(s.endsOf('second').length === 0 && s.backgroundResults().length === 0, 'something had ended before the cancel');
            const from = Date.now(); await s.driver.cancel();
            const ended = () => s.endsOf('second').length > 0;
            while (!ended() && Date.now() - from < 40_000) await wait(20);
            const interrupts = s.raw().filter(({ dir, frame }) => dir === 'in' && frame.request?.subtype === 'interrupt').length;
            brought(interrupts > 0, 'no interrupt went to the CLI');
            assert.ok(ended(), 'STAYS OPEN: the prompt had not ended 40 seconds after the cancel');
            const took = s.endsOf('second')[0].at - from;
            let after;
            try { s.prompt('third'); after = 'prompt'; } catch (error) { after = error.code ?? error.message; }
            if (after === 'prompt') { const end = Date.now() + 40_000; while (s.endsOf('third').length === 0 && Date.now() < end) await wait(20); after = s.endsOf('third')[0]?.end.stopReason ?? 'no end'; }
            await wait(2_000);
            console.log(`ROW-NOTE C3 ${how}: the prompt ended after ${took} ms as ${s.endsOf('second')[0].end.stopReason}, raw ${s.endsOf('second')[0].end.raw}; then ${after}`);
            assert.equal(s.endsOf('second').length, 1, 'the prompt ended more than once');
            assert.ok(took <= 33_000, `the prompt ended after ${took} ms`);
            assert.ok(after === 'end_turn' || after === 'claude_cancel_state_uncertain', `afterwards: ${after}`);
            if (after === 'end_turn') assert.equal(s.endsOf('third').length, 1);
        } finally { await at.close(); }
    });
}

for (const work of ['command', 'helper']) {
    test(`C4 ${work}: stop with a background ${work} open, resume, and write a prompt at once`, async () => {
        const gate = token(); let helperOpen = false;
        const at = await stage(`C4 ${work}`, async (request, out) => {
            if (request.helper) { helperOpen = true; await never; }
            if (request.name === 'first' && !request.afterTool && !request.notice) {
                if (work === 'command') out.call('Bash', { command: `node gate.cjs ${gate}`, description: 'background work', run_in_background: true });
                else out.call('Agent', { description: 'background work', prompt: 'helper-work', subagent_type: 'general-purpose', run_in_background: true });
            } else out.say(`ANSWER-${request.name}`);
        });
        try {
            const first = at.open(); first.prompt('first');
            await at.until('the end of the first prompt', () => first.endsOf('first').length > 0);
            await at.until('the background work', () => (work === 'command' ? at.model.seen.gates.includes(gate) : helperOpen));
            assert.deepEqual(first.ends(), ['first:end_turn']);
            const id = first.driver.cliSessionId;
            await first.driver.stop({ graceMs: 0 });
            const s = at.open(id); s.prompt('second');
            await at.until('the end of the second prompt', () => s.endsOf('second').length > 0 || s.log.some((one) => one.exit));
            await wait(3_000);
            brought(s.driver.cliSessionId === id, 'the session was not resumed');
            const raw = s.raw(), results = s.backgroundResults(), empty = results.filter((i) => raw[i].frame.num_turns === 0).length;
            console.log(`ROW-NOTE C4 ${work}: ${results.length} background results after the resume, ${empty} of them empty`);
            assert.equal(s.endsOf('second').length, 1, `the prompt ended ${s.endsOf('second').length} times: ${s.ends()}`);
            const [{ end }] = s.endsOf('second'), index = s.log.findIndex((one) => one.end === end);
            assert.deepEqual([end.stopReason, end.isError, end.foldedInto], ['end_turn', false, undefined]);
            assert.ok(s.log.slice(0, index).map((one) => one.text ?? '').join('').includes('ANSWER-second'), 'the prompt ended before its own answer');
            brought(results.length > 0, 'the CLI sent no background result after the resume, so the prompt had nothing to be confused with (all other checks of this row are green)');
        } finally { await at.close(); }
    });
}

test('C5: scripted frames, a prompt started inside a background turn that the cancel aborts', async () => {
    const at = await stage('C5', async (_request, out) => { out.say('done'); }, true);
    try {
        const s = at.open();
        await at.until('the output of the background turn', () => s.shown().includes('BG-OUT'));
        s.prompt('second');
        await at.until('the start of the prompt', () => s.raw().some(({ frame }) => frame.type === 'command_lifecycle' && frame.command_uuid === s.prompts.get('second')));
        await wait(300);
        const from = Date.now(); await s.driver.cancel();
        await at.until('the aborted background result', () => s.backgroundResults().length === 1);
        while (s.endsOf('second').length === 0 && Date.now() - from < 45_000) await wait(20);
        assert.ok(s.endsOf('second').length > 0, 'STAYS OPEN: the prompt had not ended 45 seconds after the cancel');
        const took = s.endsOf('second')[0].at - from;
        await wait(1_000);
        console.log(`ROW-NOTE C5: the prompt ended after ${took} ms`);
        assert.deepEqual(s.ends().filter((end) => end !== 'exit'), ['unsolicited:cancelled', 'second:cancelled']);
        assert.equal(s.endsOf('second')[0].end.raw, 'cancel accounting mismatch');
        assert.ok(took >= 29_000 && took <= 33_000, `after ${took} ms`);
        assert.deepEqual(s.problems, ['cancel state uncertain; driver stopped']);
        assert.throws(() => s.prompt('third'), { code: 'claude_cancel_state_uncertain' });
    } finally { await at.close(); }
});
