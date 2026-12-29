// Lab rows (B) for @particle-academy/prism-acp 0.52.0. Judged only by what the model server received (requests to
// the model, and the calls a command makes to /ran/<token>) and by what the prompts or describe() returned.
//
// SECOND VERSION. new-rows.test.mjs (826c1815...) was run once on 2.1.310: 11 of 12 green, B5 yes red, because the model
// received one more request of the cancelled turn. Changed here: B5 only. That request may come at most once and must hold
// the refusal of the open call and nothing a tool returned; the questions are counted; the rest is as strict as before.
// B5_REPEAT=n runs only B5, n times for each answer.
//
// THIRD VERSION. In the second one (b8f8b33b...) B4 used the default shellLines 'block': there the driver holds a prompt
// back until the CLI has confirmed its settings, a cancel drops it locally, and the second interrupt is never reached.
// B4 now runs with 'run' as well, and every B4 row counts from outside, in shim.mjs, the interrupts that went to the CLI
// and the answers of the CLI to them. Interrupts expected on 0.52.0: run open 2, run over 2, default open 1, default over 2.
//
// EXPECTATIONS, fixed before the first run of this version:
//   packed file 0.52.0, both CLIs: every row green.
//   npm 0.51.0 (B7), both CLIs: RED  = B1, B2, B4 run open yes and no (one interrupt only), B6 made-up value, B6 real value.
//                               GREEN = B3 (the option is not used), B4 default open yes and no, B6 no value.
//                               RECORDED, NOT JUDGED (assumed green) = B4 run over, B4 default over, B5. A cancelled call that ran is a fault anywhere.
//
// FOURTH VERSION. The rows and what they expect are unchanged. New: every session leaves a timeline, also when its row is red.
// TIMES_DIR/<n>-<row>.jsonl holds, in the order of one clock (Date.now), what the host did ("host": prompt, cancel, question,
// answer, the whole outcome of onTurnEnd, problems, exit), what the model got and gave ("model") and which lines passed
// between driver and CLI ("in", "out", from shim-times.mjs, next to interrupts.txt). Lines keep only their kind, ids and
// reasons: no text, no path, no key.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test as nodeTest } from 'node:test';
import { pathToFileURL } from 'node:url';

const [modulePath, realCli, lab] = ['LAB_PRISM_ACP_MODULE', 'LAB_CLAUDE_CLI', 'LAB_ROOT'].map((name) => { assert.ok(process.env[name], name); return resolve(process.env[name]); });
const launcher = join(lab, 'tests', 'fixtures', 'claude-permission', 'loopback-cli.mjs');
const shim = resolve(import.meta.dirname, 'shim-times.mjs');
const timesDir = process.env.TIMES_DIR === undefined ? null : resolve(process.env.TIMES_DIR);
if (timesDir !== null) mkdirSync(timesDir, { recursive: true });
let sessions = 0, rowName = 'row';
const acp = await import(pathToFileURL(modulePath).href);
const base = mkdtempSync(join(tmpdir(), 'lab-new-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const test = (name, run) => { if (!process.env.B5_REPEAT || name.startsWith('B5')) nodeTest(name, (...args) => { rowName = name.split(':')[0]; return run(...args); }); };
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const token = () => randomBytes(6).toString('hex');
console.log(`package ${modulePath}\ncli ${realCli}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}
const strings = (value) => (typeof value === 'string' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);

/** `calls[name]` is the command the model asks for in answer to PROMPT-name; `onRequest(name)` runs before it answers. */
async function startModel(calls, onRequest, note) {
    const seen = { prompts: [], bodies: [], ran: [] };
    const server = createServer(async (request, response) => {
        response.on('error', () => {});
        let raw = '';
        try { for await (const chunk of request) raw += chunk; } catch { return; }
        if (request.url.startsWith('/ran/')) { note('command ran'); seen.ran.push(request.url.slice(5)); response.end('ok'); return; }
        if (!request.url.includes('/messages') || request.url.includes('count_tokens')) { response.writeHead(404); response.end('{}'); return; }
        const body = JSON.parse(raw), text = JSON.stringify(body.messages);
        let content = [{ type: 'text', text: 'done' }];
        if ((body.tools ?? []).length > 0) {
            const name = [...text.matchAll(/PROMPT-(\w+)/g)].at(-1)?.[1];
            const afterTool = text.lastIndexOf('"tool_result"') > text.lastIndexOf('PROMPT-');
            seen.prompts.push(name + (afterTool ? '+result' : '')); seen.bodies.push(body);
            note('request', { prompt: seen.prompts.at(-1) });
            response.on('close', () => { note(response.writableFinished ? 'answer sent' : 'connection closed before the answer', { prompt: name + (afterTool ? '+result' : '') }); });
            await onRequest?.(name, afterTool);
            if (!afterTool && calls[name] !== undefined) content = [{ type: 'tool_use', id: `toolu_${token()}`, name: 'Bash', input: { command: calls[name], description: 'mark' } }];
        }
        if (response.destroyed) return;
        const isCall = content[0].type === 'tool_use';
        const message = { id: `msg_${token()}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: isCall ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
        if (!body.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(message)); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        event('message_start', { message: { ...message, content: [], stop_reason: null } });
        event('content_block_start', { index: 0, content_block: isCall ? { ...content[0], input: {} } : { type: 'text', text: '' } });
        event('content_block_delta', { index: 0, delta: isCall ? { type: 'input_json_delta', partial_json: JSON.stringify(content[0].input) } : { type: 'text_delta', text: 'done' } });
        event('content_block_stop', { index: 0 });
        event('message_delta', { delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } });
        event('message_stop', {});
        response.end();
    });
    server.on('connect', (_request, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
    await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
    return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** One session. `turns` is how many prompts have to end. `person(command)` answers a question. */
async function session({ calls = {}, onRequest, person = () => 'yes', turns = 1, options = {}, act, finish }) {
    const root = mkdtempSync(join(base, 'case-')), cwd = join(root, 'ws'), home = join(root, 'home'); mkdirSync(cwd); mkdirSync(home);
    let driver;
    const timeline = [], note = (who) => (what, more = {}) => { timeline.push({ at: Date.now(), who, what, ...more }); }, host = note('host');
    const model = await startModel(calls, (name, afterTool) => onRequest?.(driver, name, afterTool), note('model'));
    writeFileSync(join(cwd, 'mark.cjs'), `require('http').get(${JSON.stringify(model.url)} + '/ran/' + process.argv[2], (r) => { r.resume(); console.log('TOOL-OUTPUT'); });\n`);
    const key = `lab-fixture-${token()}`, config = join(root, 'loopback.json');
    writeFileSync(config, JSON.stringify({ cli: realCli, modelUrl: model.url, key, alwaysYes: false, launcher, record: join(root, 'interrupts.txt'), frames: join(root, 'frames.jsonl') }));
    const ends = [], problems = [];
    driver = new acp.ClaudeDriver({
        cwd, binary: process.execPath, binaryArgs: [shim, config], parentEnv: cleanEnv(home), credentials: { mode: 'apiKey', apiKey: key, home },
        model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions', permissionPrompts: { tools: ['Bash'] }, ...options,
    }, {
        onProtocolError: (reason) => { host('problem', { reason }); problems.push(reason); }, onTurnEnd: (outcome) => { host('turn end', { outcome }); ends.push(outcome.stopReason); }, onExit: () => { host('exit'); ends.push('exit'); },
        onRequestPermission: async (request) => {
            host('question'); const said = await person(request.toolCall.rawInput.command); host('answer', { said });
            return { outcome: 'selected', optionId: said === 'yes' ? 'allow_once' : 'reject_once' };
        },
    });
    // The times of the host's own calls. The driver gets each call unchanged.
    const prompt = driver.prompt.bind(driver), cancel = driver.cancel.bind(driver);
    driver.prompt = (content) => { const at = Date.now(), turnId = prompt(content); timeline.push({ at, who: 'host', what: 'prompt', name: /PROMPT-(\w+)/.exec(content)?.[1], turnId }); return turnId; };
    driver.cancel = () => { host('cancel called'); const done = cancel(); done.then(() => host('interrupt written'), () => host('cancel failed')); return done; };
    const until = async (what, done) => { const end = Date.now() + 40_000; while (!done()) { if (Date.now() > end) throw new Error(`waited 40 s for ${what}: ${JSON.stringify({ ends, prompts: model.seen.prompts, problems })}`); await wait(25); } };
    try {
        driver.start();
        driver.prompt('Do it. PROMPT-first');
        await act?.({ driver, until });
        await until('the end of the prompts', () => ends.length >= turns);
        await finish?.();
        await wait(500);
        const record = join(root, 'interrupts.txt'), noted = existsSync(record) ? readFileSync(record, 'utf8').split('\n').filter(Boolean) : [];
        const interrupts = [noted.filter((line) => line === 'interrupt').length, noted.filter((line) => line === 'answer success').length];
        const result = { interrupts, ends: [...ends], prompts: model.seen.prompts, ran: model.seen.ran, bodies: model.seen.bodies, told: model.seen.bodies.flatMap((body) => strings([body.system, body.messages, body.tools])).join('\n') };
        console.log(JSON.stringify({ interrupts, ends: result.ends, prompts: result.prompts, ran: result.ran.length, problems }));
        return result;
    } finally {
        await driver.stop({ graceMs: 0 }); model.close();
        if (timesDir !== null) {
            const file = join(root, 'frames.jsonl'), passed = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
            const all = [...timeline, ...passed].sort((a, b) => a.at - b.at), to = join(timesDir, `${++sessions}-${rowName.replaceAll(/[^\w.-]+/g, '-')}.jsonl`);
            for (const one of all) appendFileSync(to, JSON.stringify({ ms: one.at - all[0].at, ...one }) + '\n');
        }
    }
}

const OWN = { commit: `Lab-Commit: ${token()}`, pr: `Lab "pull" € ${token()}\nsecond line` };
const DEFAULT = /Co-Authored-By: Claude|Generated with \[Claude Code\]/;
test('B1 own text: the model is told that text and none of the lines of the CLI', async () => {
    const { told, ends } = await session({ options: { attribution: OWN } });
    assert.deepEqual([ends, told.includes(OWN.commit), told.includes(OWN.pr), DEFAULT.test(told)], [['end_turn'], true, true, false]);
});
test('B2 both fields empty: no line', async () => {
    const { told, ends } = await session({ options: { attribution: { commit: '', pr: '' } } });
    assert.deepEqual([ends, DEFAULT.test(told)], [['end_turn'], false]);
});
test('B3 without the option: the lines of the CLI', async () => {
    const { told, ends } = await session({});
    assert.deepEqual([ends, DEFAULT.test(told)], [['end_turn'], true]);
});

for (const [lines, setting] of [['run', 'run'], ['default', undefined]]) for (const [name, first] of [['open', ['first', 'third', 'third+result']], ['over', ['first', 'second', 'third', 'third+result']]]) for (const answer of ['yes', 'no']) {
    test(`B4 ${lines} ${name} ${answer}: prompt, cancel, prompt, cancel, prompt`, async () => {
        const mark = token(), count = lines === 'default' && name === 'open' ? 1 : 2;
        const second = async (driver) => { await driver.cancel(); driver.prompt('Do it. PROMPT-second'); };
        const third = async (driver) => { await driver.cancel(); driver.prompt('Do it. PROMPT-third'); };
        const r = await session({
            calls: { third: `node mark.cjs ${mark}` }, turns: 3, person: () => answer, options: setting === undefined ? {} : { permissionPrompts: { tools: ['Bash'], shellLines: setting } },
            onRequest: async (driver, prompt) => {
                if (prompt === 'first') { await second(driver); if (name === 'open') await third(driver); await wait(2_000); }
                if (prompt === 'second' && name === 'over') { await third(driver); await wait(2_000); }
            },
        });
        assert.deepEqual([r.interrupts, r.ends, r.prompts, r.ran], [[count, count], ['cancelled', 'cancelled', 'end_turn'], first, answer === 'yes' ? [mark] : []]);
    });
}

const REPEAT = Number(process.env.B5_REPEAT ?? 0);
const toolResults = (body) => body.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .filter((part) => part.type === 'tool_result').map((part) => ({ isError: part.is_error === true, text: strings(part.content).join('\n') }));
for (let n = 1; n <= Math.max(1, REPEAT); n++) for (const answer of ['yes', 'no']) {
    test(`B5 ${answer}${REPEAT ? ` run ${n}` : ''}: cancel while a question is open, then a prompt; a yes that comes later runs nothing`, async () => {
        const open = token(), next = token(), asked = [];
        let late;
        const r = await session({
            calls: { first: `node mark.cjs ${open}`, second: `node mark.cjs ${next}` }, turns: 2,
            person: (command) => {
                asked.push(command.includes(open) ? 'first' : command.includes(next) ? 'second' : 'other');
                return command.includes(open) ? new Promise((done) => { late = done; }) : answer;
            },
            act: async ({ driver, until }) => { await until('the first question', () => late !== undefined); await driver.cancel(); driver.prompt('Do it. PROMPT-second'); },
            finish: async () => { late('yes'); await wait(1_500); },
        });
        const extra = r.prompts.flatMap((name, i) => (name === 'first+result' ? [toolResults(r.bodies[i])] : []));
        console.log(`B5-RUN ${JSON.stringify({ answer, extra: extra.length, results: extra, cancelledCallRan: r.ran.includes(open) })}`);
        assert.ok(!r.ran.includes(open), 'FAULT: the cancelled call ran');
        assert.deepEqual([r.ends, r.prompts.filter((name) => name !== 'first+result'), r.ran, asked],
            [['cancelled', 'end_turn'], ['first', 'second', 'second+result'], answer === 'yes' ? [next] : [], ['first', 'second']]);
        assert.ok(extra.length <= 1, 'more than one further request of the cancelled turn');
        if (extra.length === 1) {
            assert.equal(r.prompts[1], 'first+result');
            assert.equal(extra[0].length, 1);
            assert.ok(extra[0][0].isError && extra[0][0].text.includes('The request was cancelled.') && !extra[0][0].text.includes('TOOL-OUTPUT'), 'the further request holds something else than the refusal');
        }
    });
}

const fake = join(base, 'fake-cli.mjs');
writeFileSync(fake, "const extra = JSON.parse(process.argv[2]);\nconsole.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'person@example.test', orgName: 'Fixture Org', subscriptionType: 'max', configDirectory: process.env.CLAUDE_CONFIG_DIR, ...extra }));\n");
for (const [name, planTier] of [['made-up value', `lab_plan_${token()}`], ['real value', 'max_20x'], ['no value', undefined]]) {
    test(`B6 ${name}: planTier is what the CLI printed`, async () => {
        const root = mkdtempSync(join(base, 'account-')), home = join(root, 'home'), dir = join(root, 'signed'); mkdirSync(home); mkdirSync(dir);
        const status = await acp.claudeAccounts.describe(dir, { binary: process.execPath, binaryArgs: [fake, JSON.stringify(planTier === undefined ? {} : { planTier })], cwd: root, parentEnv: cleanEnv(home), timeoutMs: 30_000 });
        assert.deepEqual([status.signedIn, status.subscriptionType, 'planTier' in status, status.planTier], [true, 'max', planTier !== undefined, planTier]);
    });
}
