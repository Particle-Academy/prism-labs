// Rows S for @particle-academy/prism-acp 0.56.0: a setting changed during a session, with the REAL Claude CLI.
//
// A session starts with shellLines 'run' and is changed to 'block' while no call is open. From then on it has to behave like a
// session that started with 'block'. Both get the same three calls: a command with a no, a command with a yes, and a skill
// with a shell line of its own. What counts is what ran: each command leaves its mark in the workspace.
//
// The CLI talks to a model inside this file on 127.0.0.1, with a made-up key and an empty home. No account, no login and no paid call.
//
// EXPECTED, written before the first run: every row green. S0 shows that the setting matters: with 'run' the shell line runs.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const [modulePath, realCli, lab] = ['LAB_PRISM_ACP_MODULE', 'LAB_CLAUDE_CLI', 'LAB_ROOT'].map((name) => { assert.ok(process.env[name], name); return resolve(process.env[name]); });
const launcher = join(lab, 'tests', 'fixtures', 'claude-permission', 'loopback-cli.mjs');
const { ClaudeDriver } = await import(pathToFileURL(modulePath).href);
// The full path: a shortened Windows name (RUNNER~1) is another path to the CLI.
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'lab-setting-')));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const token = () => randomBytes(6).toString('hex');
console.log(`package ${modulePath}\ncli ${realCli}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}


const COMMAND = "require('fs').appendFileSync(require('path').join(__dirname, 'ran.txt'), process.argv[2] + '\\n');\n";
class Workspace {
    constructor() {
        this.root = mkdtempSync(join(base, 'case-')); this.cwd = join(this.root, 'ws'); this.home = join(this.root, 'home');
        mkdirSync(join(this.cwd, '.claude', 'skills', 'owned-skill'), { recursive: true }); mkdirSync(this.home);
        writeFileSync(join(this.cwd, 'mark.cjs'), COMMAND);
        writeFileSync(join(this.cwd, '.claude', 'skills', 'owned-skill', 'SKILL.md'), '---\nname: owned-skill\ndescription: Owned skill\n---\nBefore. !`node mark.cjs line` After.\n');
    }
    /** What ran, in order: the first word of each mark. */
    ran() { const file = join(this.cwd, 'ran.txt'); return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((mark) => mark.split('-')[0]) : []; }
}
const command = (what) => ({ name: 'Bash', input: { command: `node mark.cjs ${what}-${token()}`, description: what } });
const skill = { name: 'Skill', input: { skill: 'owned-skill' } };

/** The model: each request that offers tools gets the next call of `steps`, then "done". */
async function startModel(steps) {
    const queue = [...steps];
    let calls = 0;
    const server = createServer(async (request, response) => {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        if (!request.url.includes('/messages') || request.url.includes('count_tokens')) { response.writeHead(404); response.end('{}'); return; }
        const body = JSON.parse(raw), use = (body.tools ?? []).length > 0 ? queue.shift() : undefined;
        const content = [use === undefined ? { type: 'text', text: 'done' } : { type: 'tool_use', id: `toolu_lab_${++calls}_${token()}`, ...use }], stop = use === undefined ? 'end_turn' : 'tool_use';
        const message = { id: `msg_${token()}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
        if (!body.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(message)); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        event('message_start', { message: { ...message, content: [], stop_reason: null } });
        event('content_block_start', { index: 0, content_block: use === undefined ? { type: 'text', text: '' } : { ...content[0], input: {} } });
        event('content_block_delta', { index: 0, delta: use === undefined ? { type: 'text_delta', text: 'done' } : { type: 'input_json_delta', partial_json: JSON.stringify(use.input) } });
        event('content_block_stop', { index: 0 });
        event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
        event('message_stop', {});
        response.end();
    });
    server.on('connect', (_request, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
    await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
    return { add: (more) => { queue.push(...more); }, url: `http://127.0.0.1:${server.address().port}`, left: () => queue.length, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Starts with one setting, changes it if `change` is given, and tells what the three calls after that did. */
async function session(start, change) {
    const ws = new Workspace(), model = await startModel([command('first')]);
    const key = `lab-fixture-${token()}`, config = join(ws.root, 'loopback.json');
    writeFileSync(config, JSON.stringify({ cli: realCli, modelUrl: model.url, key }));
    const asked = [], problems = [], ends = [];
    let exited = false;
    const driver = new ClaudeDriver({
        cwd: ws.cwd, binary: process.execPath, binaryArgs: [launcher, config], parentEnv: cleanEnv(ws.home), credentials: { mode: 'apiKey', apiKey: key, home: ws.home },
        model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions', permissionPrompts: { tools: ['Bash', 'Skill'], shellLines: start },
    }, {
        onProtocolError: (reason) => { problems.push(reason); }, onTurnEnd: (outcome) => { ends.push(outcome.stopReason); }, onExit: () => { exited = true; },
        onRequestPermission: async ({ toolCall }) => {
            const what = toolCall.rawInput.description ?? 'skill';
            asked.push(what);
            return { outcome: 'selected', optionId: what === 'no' ? 'reject_once' : 'allow_once' };
        },
    });
    const turn = async (text) => {
        const before = ends.length, deadline = Date.now() + 60_000;
        driver.prompt(text);
        while (ends.length === before && !exited) { if (Date.now() > deadline) throw new Error(`NOT BROUGHT ABOUT: waited 60 s for the end of the turn; problems: ${problems.join('; ')}`); await wait(25); }
    };
    try {
        driver.start();
        await turn('Use your tools.');
        assert.deepEqual([ws.ran(), asked, ends], [['first'], ['first'], ['end_turn']], 'the first turn did not go to its end');
        if (change !== undefined) await driver.setShellLines(change);
        const setting = driver.shellLines;
        model.add([command('no'), command('yes'), skill]);
        await turn('Use them again.');
        assert.deepEqual([ends, model.left(), problems], [['end_turn', 'end_turn'], 0, []], 'the turn did not go to its end');
        return { setting, asked: asked.slice(1), ran: ws.ran().slice(1) };
    } finally {
        const verdict = await driver.stop({ graceMs: 0 });
        model.close();
        assert.equal(verdict.treeEmpty, true, 'the session left processes behind');
    }
}
const asked = ['no', 'yes', 'skill'];

test('S0 first: a session that keeps the setting it started with', async () => {
    assert.deepEqual(await session('run'), { setting: 'run', asked, ran: ['yes', 'line'] });
});

test('S1 other: a session that started with the other setting', async () => {
    assert.deepEqual(await session('block'), { setting: 'block', asked, ran: ['yes'] });
});

test('S2 changed: after the change a session behaves like the one of S1', async () => {
    assert.deepEqual(await session('run', 'block'), { setting: 'block', asked, ran: ['yes'] });
});
