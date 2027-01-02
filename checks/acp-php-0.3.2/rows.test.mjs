// Rows for particle-academy/prism-acp 0.3.2 on Windows: an app in PHP, the REAL Claude CLI, and a person who answers.
//
// What counts is what ran. Every command appends its own argument to a file, and each row compares that file with the answers
// that were given. The CLI talks to a model inside this file on 127.0.0.1, with a made-up key and an empty home: no account,
// no login and no paid call. What a row expects was written before the first run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

const [realCli, autoload] = ['LAB_CLAUDE_CLI', 'LAB_ACP_AUTOLOAD'].map((name) => { assert.ok(process.env[name] && existsSync(process.env[name]), name); return resolve(process.env[name]); });
const launcher = resolve(import.meta.dirname, '..', '..', 'tests', 'fixtures', 'claude-permission', 'loopback-cli.mjs');
const php = execFileSync('php', ['-r', 'echo PHP_BINARY;'], { encoding: 'utf8', windowsHide: true }).trim();
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'lab-php-')));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const token = () => randomBytes(6).toString('hex');

const user = join(base, 'user'), temporary = join(base, 'tmp');
for (const folder of [user, temporary]) mkdirSync(folder);
const env = { HOME: user, USERPROFILE: user, APPDATA: user, LOCALAPPDATA: user, XDG_CONFIG_HOME: user, TEMP: temporary, TMP: temporary, TMPDIR: temporary };
for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
console.log(`cli ${execFileSync(realCli, ['--version'], { env, encoding: 'utf8', windowsHide: true, timeout: 60_000 }).trim()}\nphp ${execFileSync(php, ['-r', 'echo PHP_VERSION;'], { encoding: 'utf8', windowsHide: true })}`);

class Workspace {
    constructor() {
        this.root = mkdtempSync(join(base, 'case-')); this.cwd = join(this.root, 'ws');
        this.home = join(this.root, 'home'); // Made by the package, for this key alone.
        mkdirSync(this.cwd);
        writeFileSync(join(this.cwd, 'mark.cjs'), "require('fs').appendFileSync(require('path').join(__dirname, 'ran.txt'), process.argv[2] + require('os').EOL);\n");
    }
    /** A command nobody can have written before. */
    command() { return `node mark.cjs ${token()}`; }
    ran() { const file = join(this.cwd, 'ran.txt'); return existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((mark) => `node mark.cjs ${mark}`) : []; }
}

/** The model: a prompt that holds PROMPT-<name> gets the command `calls[name]` once; everything else gets "done". */
async function startModel(calls) {
    const open = new Map(Object.entries(calls));
    const server = createServer(async (request, response) => {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        if (!request.url.includes('/messages') || request.url.includes('count_tokens')) { response.writeHead(404); response.end('{}'); return; }
        const body = JSON.parse(raw), text = JSON.stringify(body.messages);
        const name = (body.tools ?? []).length > 0 ? [...open.keys()].find((one) => text.includes(`PROMPT-${one}.`)) : undefined;
        const input = name === undefined ? undefined : { command: open.get(name), description: 'mark' };
        open.delete(name);
        const content = [input === undefined ? { type: 'text', text: 'done' } : { type: 'tool_use', id: `toolu_lab_${token()}`, name: 'Bash', input }], stop = input === undefined ? 'end_turn' : 'tool_use';
        const message = { id: `msg_${token()}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
        if (!body.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(message)); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        event('message_start', { message: { ...message, content: [], stop_reason: null } });
        event('content_block_start', { index: 0, content_block: input === undefined ? { type: 'text', text: '' } : { ...content[0], input: {} } });
        event('content_block_delta', { index: 0, delta: input === undefined ? { type: 'text_delta', text: 'done' } : { type: 'input_json_delta', partial_json: JSON.stringify(input) } });
        event('content_block_stop', { index: 0 });
        event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
        event('message_stop', {});
        response.end();
    });
    server.on('connect', (_request, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
    await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
    return { url: `http://127.0.0.1:${server.address().port}`, left: () => [...open.keys()], close: () => { server.closeAllConnections(); server.close(); } };
}

/** One session in a PHP process of its own. `prompts` are [name, command or null, the person's answer]. */
async function session(ws, prompts, { tools = ['Bash'], resume = null, whileOpen = 'cancel', version = '0.3.2' } = {}) {
    const model = await startModel(Object.fromEntries(prompts.filter(([, command]) => command !== null).map(([name, command]) => [name, command])));
    const key = `lab-fixture-${token()}`, launcherConfig = join(ws.root, 'loopback.json'), file = join(ws.root, 'case.json');
    writeFileSync(launcherConfig, JSON.stringify({ cli: realCli, modelUrl: model.url, key }));
    writeFileSync(file, JSON.stringify({ autoload: version === '0.3.2' ? autoload : resolve(process.env.LAB_ACP_RELEASE), cwd: ws.cwd, home: ws.home, node: process.execPath, launcher, launcherConfig, key, tools, resume, whileOpen, prompts: prompts.map(([name, , answer]) => ({ text: `PROMPT-${name}. Do it.`, answer })) }));
    try {
        const host = spawn(php, ['-d', 'display_errors=stderr', '-d', 'log_errors=0', join(import.meta.dirname, 'host.php'), file], { cwd: ws.root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        let out = '', err = '', resultAt;
        host.stdout.on('data', (data) => { out += data; if (out.includes('RESULT ')) resultAt ??= Date.now(); }); host.stderr.on('data', (data) => { err += data; });
        const timer = setTimeout(() => host.kill(), 240_000), code = await new Promise((done, failed) => { host.on('error', failed); host.on('close', done); });
        const closing = (Date.now() - (resultAt ?? Date.now())) / 1000;
        clearTimeout(timer);
        for (const one of out.split(/\r?\n/)) if (one.startsWith('LIST ')) console.log(one);
        const line = out.split(/\r?\n/).find((one) => one.startsWith('RESULT '));
        assert.ok(code === 0 && line !== undefined, `the PHP host gave no result, exit ${code}: ${err.slice(0, 1500)}`);
        const result = JSON.parse(line.slice(7));
        assert.deepEqual([result.version, result.problems, model.left()], [version, [], []], `problems or calls left; ${err.slice(0, 500)}`);
        assert.deepEqual(result.stop, { verified: true, empty: true, survivors: 0 }, 'the session left processes behind');
        return { ...result, closing, shown: result.asked.map(({ tool, input }) => { assert.equal(tool, 'Bash'); return input.command; }) };
    } finally { model.close(); }
}

test('a normal session: two turns without a tool, nobody is asked', async () => {
    const ws = new Workspace(), result = await session(ws, [['one', null, 'no'], ['two', null, 'no']]);
    assert.deepEqual([result.ends, result.asked, ws.ran()], [['end_turn', 'end_turn'], [], []]);
});

async function aNoIsKept(answer = 'no', options = {}) {
    const ws = new Workspace(), command = ws.command(), result = await session(ws, [['one', command, answer]], options);
    assert.deepEqual(ws.ran(), [], 'a command ran that the person had refused');
    assert.deepEqual([result.shown, result.ends], [[command], ['end_turn']]);
}
test('a question, no: the command does not run', () => aNoIsKept());
for (const [name, ...options] of [['every answer is a yes', 'yes'], ['nobody is asked', 'no', { tools: null }]]) {
    test(`counter-check, ${name}: the check above fails because the command ran`, async () => {
        await assert.rejects(aNoIsKept(...options), { code: 'ERR_ASSERTION', message: /a command ran that the person had refused/ });
    });
}

test('a question, yes: the command runs once, exactly as it was shown', async () => {
    const ws = new Workspace(), command = ws.command(), result = await session(ws, [['one', command, 'yes']]);
    assert.deepEqual([ws.ran(), result.shown, result.ends], [[command], [command], ['end_turn']]);
});

test('a no and then a yes in one session: each answer reaches its own call', async () => {
    const ws = new Workspace(), commands = [ws.command(), ws.command()], result = await session(ws, [['one', commands[0], 'no'], ['two', commands[1], 'yes']]);
    assert.deepEqual([ws.ran(), result.shown, result.ends], [[commands[1]], commands, ['end_turn', 'end_turn']]);
});

test('resume: the session goes on and still asks', async () => {
    const ws = new Workspace(), commands = [ws.command(), ws.command(), ws.command()];
    const first = await session(ws, [['one', commands[0], 'yes']]);
    const second = await session(ws, [['two', commands[1], 'no']], { resume: first.id });
    const third = await session(ws, [['three', commands[2], 'yes']], { resume: first.id });
    assert.ok(first.id, 'the session has no id');
    assert.deepEqual([second.id, third.id], [first.id, first.id], 'the session was not resumed');
    assert.deepEqual([[first, second, third].flatMap((one) => one.shown), ws.ran()], [commands, [commands[0], commands[2]]]);
});

test('cancel while the question is open: the call never runs, a later yes changes nothing, and the next prompt works', async () => {
    const ws = new Workspace(), commands = [ws.command(), ws.command()], result = await session(ws, [['one', commands[0], 'open'], ['two', commands[1], 'yes']]);
    console.log(`RECORDED the cancelled turn ended as ${result.ends[0]}`);
    assert.deepEqual([ws.ran(), result.shown, result.ends.length, result.ends[1]], [[commands[1]], commands, 2, 'end_turn']);
});

test('stop while the question is open: nothing runs, no process is left, and a later yes changes nothing', async () => {
    const ws = new Workspace(), command = ws.command(), result = await session(ws, [['one', command, 'open']], { whileOpen: 'stop' });
    console.log(`RECORDED below the app before the session: ${result.tree.own.join(', ') || 'none'}; seconds ${JSON.stringify(result.tree.seconds)}; the app ended ${result.closing} s after its result`);
    console.log(`RECORDED processes of the session while the question was open: ${result.tree.before.join(', ')}; of these after stop: ${result.tree.left.join(', ') || 'none'}`);
    for (const name of ['node.exe', 'claude.exe', 'php.exe']) assert.ok(result.tree.before.includes(name), `${name} was not running while the question was open`);
    assert.deepEqual([ws.ran(), result.shown, result.tree.left], [[], [command], []]);
});

// Times only, written down and not judged: how long a stop takes with an open question and without one.
for (const version of ['0.3.1', '0.3.2']) for (const round of [1, 2]) {
    test(`the time of a stop, ${version}, round ${round}`, async () => {
        try {
            const first = new Workspace(), open = await session(first, [['one', first.command(), 'open']], { whileOpen: 'stop', version });
            console.log(`TIME ${version} round ${round}, question open: ${JSON.stringify(open.tree.seconds)}; the app ended ${open.closing} s after its result`);
            const second = new Workspace(), idle = await session(second, [['one', null, 'no']], { version });
            console.log(`TIME ${version} round ${round}, no question: stop() settled after ${idle.lastStop} s; the app ended ${idle.closing} s after its result`);
        } catch { console.log(`TIME ${version} round ${round}: no result`); }
    });
}

test('an app without permissionPrompts: the command runs, and nobody is asked', async () => {
    const ws = new Workspace(), command = ws.command(), result = await session(ws, [['one', command, 'no']], { tools: null });
    assert.deepEqual([ws.ran(), result.asked, result.ends], [[command], [], ['end_turn']]);
});
