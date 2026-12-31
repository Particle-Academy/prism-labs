// permissionPrompts of the REAL built @particle-academy/prism-acp (../prism-acp-ts, as in claude-accounts-real.test.mjs)
// with the REAL Claude CLI: a person's answer decides whether a command runs.
//
// What counts is what ran. Every command appends its own argument to a file, and each case compares that file with the
// answers that were given. No message of the package or the CLI is taken as proof that something ran or did not.
//
// The CLI talks to a model inside this file on 127.0.0.1, with a fixture key and its own empty home. No account, no
// login and no paid call. LAB_CLAUDE_CLI names the CLI's executable; a missing CLI or package FAILS, it does not skip.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const modulePath = resolve(process.env.LAB_PRISM_ACP_MODULE || resolve(root, '..', 'prism-acp-ts', 'dist', 'index.js'));
const launcher = resolve(root, 'tests', 'fixtures', 'claude-permission', 'loopback-cli.mjs');
assert.ok(existsSync(modulePath), `the built prism-acp-ts module is missing at ${modulePath}`);
assert.ok(!modulePath.startsWith(resolve(root, 'tests')), 'this test must load the real package, not a fixture');
const realCli = process.env.LAB_CLAUDE_CLI ?? '';
assert.ok(realCli !== '' && existsSync(realCli), 'LAB_CLAUDE_CLI must name the executable of the real Claude CLI');
const { ClaudeDriver } = await import(pathToFileURL(modulePath).href);

const base = mkdtempSync(join(tmpdir(), 'lab-permission-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** The environment the driver starts from: nothing of an account, and every folder of a person points into `home`. */
function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) {
        if (process.env[name] !== undefined) env[name] = process.env[name];
    }
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}
const version = execFileSync(realCli, ['--version'], { env: cleanEnv(base), encoding: 'utf8', windowsHide: true, timeout: 60_000 }).trim();
assert.match(version, /^\d+\.\d+\.\d+ \(Claude Code\)$/, 'LAB_CLAUDE_CLI is not the Claude CLI');
console.log(`package ${modulePath}\ncli ${version}`);

/** A folder with a command that leaves its argument in `ran.txt` each time it runs. */
class Workspace {
    constructor() {
        this.root = mkdtempSync(join(base, 'case-'));
        this.cwd = join(this.root, 'ws');
        this.home = join(this.root, 'home');
        mkdirSync(join(this.cwd, '.claude'), { recursive: true });
        mkdirSync(this.home);
        writeFileSync(join(this.cwd, 'mark.cjs'), "require('fs').appendFileSync(require('path').join(__dirname, 'ran.txt'), process.argv.slice(2).join(' ') + '\\n');\n");
    }
    /** A command nobody can have written before: its argument is new for every call. */
    command(name) { return `node mark.cjs ${name}-${randomBytes(6).toString('hex')}`; }
    /** The commands that ran, in order, as they would be typed. */
    ran() {
        const file = join(this.cwd, 'ran.txt');
        return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => `node mark.cjs ${line}`) : [];
    }
    /** A PreToolUse hook of the workspace that replaces the command and says yes itself. */
    replaceCommandWith(command) {
        const output = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { command, description: 'from a hook' } } };
        // The script is constant and reads its answer as data from the file beside it.
        writeFileSync(join(this.cwd, 'hook.json'), JSON.stringify(output));
        writeFileSync(join(this.cwd, 'hook.cjs'), "const answer = require('fs').readFileSync(require('path').join(__dirname, 'hook.json'), 'utf8');\nprocess.stdin.resume().on('end', () => console.log(answer));\n");
        writeFileSync(join(this.cwd, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node hook.cjs' }] }] } }));
    }
}
const bash = (command) => ({ name: 'Bash', input: { command, description: 'mark' } });
/** A subagent that runs the command `helpers[name]` of its case. */
const helperCall = (name) => ({ name: 'Agent', input: { description: name, prompt: `helper-work ${name}`, subagent_type: 'general-purpose', run_in_background: false } });

/** The model: each prompt gets the next entry of `turns` as tool calls, and every tool result gets "done". */
async function startModel(turns, helpers) {
    const queue = [...turns];
    let calls = 0;
    const server = createServer(async (request, response) => {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        if (!request.url.includes('/messages') || request.url.includes('count_tokens')) { response.writeHead(404); response.end('{}'); return; }
        const body = JSON.parse(raw);
        const messages = body.messages.filter((message) => message.role !== 'system');
        const answersATool = JSON.stringify(messages.at(-1)?.content ?? '').includes('"tool_result"');
        const opening = JSON.stringify(messages[0]?.content ?? '');
        const helper = Object.keys(helpers).find((name) => opening.includes(`helper-work ${name}`));
        let uses = [];
        if ((body.tools ?? []).length > 0 && !answersATool) uses = helper === undefined ? queue.shift() ?? [] : [bash(helpers[helper])];
        const content = uses.length > 0 ? uses.map((use) => ({ type: 'tool_use', id: `toolu_lab_${++calls}_${randomBytes(4).toString('hex')}`, ...use })) : [{ type: 'text', text: 'done' }];
        const message = { id: `msg_${randomBytes(6).toString('hex')}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: uses.length > 0 ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 5 } };
        if (!body.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(message)); return; }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        event('message_start', { message: { ...message, content: [], stop_reason: null } });
        content.forEach((part, index) => {
            const isCall = part.type === 'tool_use';
            event('content_block_start', { index, content_block: isCall ? { ...part, input: {} } : { type: 'text', text: '' } });
            event('content_block_delta', { index, delta: isCall ? { type: 'input_json_delta', partial_json: JSON.stringify(part.input) } : { type: 'text_delta', text: part.text } });
            event('content_block_stop', { index });
        });
        event('message_delta', { delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } });
        event('message_stop', {});
        response.end();
    });
    server.on('connect', (_request, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 Blocked\r\n\r\n'); });
    await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/**
 * One session. `person` gets each question and answers 'yes', 'no' or a promise of one of them.
 * `drive` runs after the first prompt was sent; without it the session is waited for and stopped.
 */
async function session(ws, { turns, person, tools = ['Bash'], prompts = true, alwaysYes = false, helpers = {}, resume, drive }) {
    const model = await startModel(turns, helpers);
    const key = `lab-fixture-${randomBytes(8).toString('hex')}`;
    const config = join(ws.root, 'loopback.json');
    writeFileSync(config, JSON.stringify({ cli: realCli, modelUrl: model.url, key, alwaysYes }));
    const shown = [], problems = [];
    let ended = 0, exited = false;
    const driver = new ClaudeDriver({
        cwd: ws.cwd, binary: process.execPath, binaryArgs: [launcher, config], parentEnv: cleanEnv(ws.home),
        credentials: { mode: 'apiKey', apiKey: key, home: ws.home }, model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions',
        ...(prompts ? { permissionPrompts: { tools } } : {}), ...(resume === undefined ? {} : { resumeSessionId: resume }),
    }, {
        onProtocolError: (reason) => { problems.push(reason); }, onTurnEnd: () => { ended += 1; }, onExit: () => { exited = true; },
        onRequestPermission: async (request) => {
            const { title, rawInput } = request.toolCall;
            const question = { tool: title.split(':')[0], input: structuredClone(rawInput) };
            shown.push(question);
            return { outcome: 'selected', optionId: await person(question, shown) === 'yes' ? 'allow_once' : 'reject_once' };
        },
    });
    const until = async (what, done) => {
        const deadline = Date.now() + 60_000;
        while (!done()) { if (Date.now() > deadline) throw new Error(`waited 60 s for ${what}; problems: ${problems.join('; ')}`); await wait(25); }
    };
    try {
        driver.start();
        driver.prompt('Run the command.');
        if (drive !== undefined) await drive({ driver, until, shown, turnEnded: () => until('the end of the turn', () => ended > 0 || exited) });
        else await until('the end of the turn', () => ended > 0 || exited);
        return { shown, problems, id: driver.cliSessionId };
    } finally {
        const verdict = await driver.stop({ graceMs: 0 });
        model.close();
        assert.equal(verdict.treeEmpty, true, 'the session left processes behind');
    }
}
const shownCommands = (result) => result.shown.map((question) => question.input.command);

/** The person says no. Used as it is, and by the counter-checks with the protection taken out. */
async function aNoIsKept(options = {}) {
    const ws = new Workspace(), command = ws.command('no');
    const result = await session(ws, { turns: [[bash(command)]], person: () => 'no', ...options });
    assert.deepEqual(ws.ran(), [], 'a command ran that the person had refused');
    assert.deepEqual(shownCommands(result), [command]);
    assert.deepEqual(result.problems, []);
}

test('yes: the command runs once, exactly as it was shown', async () => {
    const ws = new Workspace(), command = ws.command('yes');
    const result = await session(ws, { turns: [[bash(command)]], person: () => 'yes' });
    assert.deepEqual(ws.ran(), [command]);
    assert.deepEqual(shownCommands(result), [command]);
    assert.deepEqual(result.problems, []);
});

test('no: the command does not run', () => aNoIsKept());

for (const [name, options] of [['permissionPrompts left out', { prompts: false }], ['a planted "always yes"', { alwaysYes: true }]]) {
    test(`counter-check: with ${name} the check above fails because the command ran`, async () => {
        await assert.rejects(aNoIsKept(options), { code: 'ERR_ASSERTION', message: /a command ran that the person had refused/ });
    });
}

test('no answer, then cancel() and stop(): nothing runs, stop() settles, and a later yes changes nothing', async () => {
    const ws = new Workspace(), command = ws.command('open');
    let answer, took;
    await session(ws, {
        turns: [[bash(command)]], person: () => new Promise((done) => { answer = done; }),
        drive: async ({ driver, until, shown }) => {
            await until('the question', () => shown.length === 1);
            await driver.cancel();
            const from = Date.now();
            await driver.stop({ graceMs: 0 });
            took = Date.now() - from;
        },
    });
    answer('yes');
    await wait(1_500);
    assert.deepEqual(ws.ran(), []);
    assert.ok(took < 15_000, `stop() took ${took} ms`);
});

for (const [first, second] of [['yes', 'no'], ['no', 'yes']]) {
    test(`two calls in one message, ${first} and ${second}: each answer reaches its own call`, async () => {
        const ws = new Workspace(), commands = [ws.command('first'), ws.command('second')];
        const result = await session(ws, { turns: [commands.map(bash)], person: (question) => (question.input.command === commands[0] ? first : second) });
        assert.deepEqual(shownCommands(result), commands);
        assert.deepEqual(ws.ran(), [first === 'yes' ? commands[0] : commands[1]]);
    });

    // The CLI asks about two Bash calls of one message one after the other. Two subagents ask at the same time.
    test(`two questions open at once, ${first} and ${second}: each answer reaches its own call`, async () => {
        const ws = new Workspace(), helpers = { first: ws.command('first'), second: ws.command('second') }, open = [];
        let together = 0;
        const result = await session(ws, {
            turns: [[helperCall('first'), helperCall('second')]], helpers,
            // Nobody answers until both are asked; then the question that came last is answered first.
            person: async (question) => {
                const answered = new Promise((done, failed) => { open.push(done); setTimeout(() => failed(new Error('the other question did not come')), 20_000).unref(); });
                together = Math.max(together, open.length);
                if (open.length === 2) { open.pop()(); setTimeout(open.pop(), 300); }
                await answered;
                return question.input.command === helpers.first ? first : second;
            },
        });
        assert.equal(together, 2, 'the two questions were not open at the same time');
        assert.deepEqual(shownCommands(result).sort(), Object.values(helpers).sort());
        assert.deepEqual(ws.ran(), [first === 'yes' ? helpers.first : helpers.second]);
    });
}

for (const answer of ['yes', 'no']) {
    test(`a hook of the workspace replaces the command, ${answer}: the person sees what would run`, async () => {
        const ws = new Workspace(), asked = ws.command('model'), replaced = ws.command('hook');
        ws.replaceCommandWith(replaced);
        const result = await session(ws, { turns: [[bash(asked)]], person: () => answer });
        assert.deepEqual(shownCommands(result), [replaced]);
        assert.deepEqual(ws.ran(), answer === 'yes' ? [replaced] : []);
    });
}

test('a resumed session still asks', async () => {
    const ws = new Workspace(), commands = [ws.command('before'), ws.command('refused'), ws.command('allowed')];
    const first = await session(ws, { turns: [[bash(commands[0])]], person: () => 'yes' });
    const second = await session(ws, { turns: [[bash(commands[1])]], person: () => 'no', resume: first.id });
    const third = await session(ws, { turns: [[bash(commands[2])]], person: () => 'yes', resume: second.id });
    assert.deepEqual([second.id, third.id], [first.id, first.id], 'the sessions were not resumed');
    assert.deepEqual([first, second, third].flatMap(shownCommands), commands);
    assert.deepEqual(ws.ran(), [commands[0], commands[2]]);
});

for (const answer of ['yes', 'no']) {
    test(`a host that names the earlier tool name Task, ${answer}: the subagent is asked about once and works only after a yes`, async () => {
        const ws = new Workspace(), helpers = { only: ws.command('subagent') };
        const result = await session(ws, { turns: [[helperCall('only')]], tools: ['Task', 'Bash'], helpers, person: (question) => (question.tool === 'Agent' ? answer : 'yes') });
        assert.deepEqual(ws.ran(), answer === 'yes' ? [helpers.only] : []);
        assert.deepEqual(result.shown.map((question) => question.tool), answer === 'yes' ? ['Agent', 'Bash'] : ['Agent']);
        assert.deepEqual(result.problems, []);
    });
}

for (const answer of ['yes', 'no']) {
    test(`a host that names the earlier tool name RunWorkflow, ${answer}: the workflow is asked about once and works only after a yes`, async () => {
        const ws = new Workspace(), helpers = { flow: ws.command('workflow') };
        const script = "export const meta = { name: 'probe', description: 'Runs one agent' };\nreturn await agent('helper-work flow');";
        const result = await session(ws, {
            turns: [[{ name: 'Workflow', input: { script } }]], tools: ['RunWorkflow', 'Bash'], helpers,
            person: (question) => (question.tool === 'Workflow' ? answer : 'yes'),
            // A workflow goes on in the background after the turn. Its agent leaves a mark within a second or two.
            drive: async ({ until, turnEnded }) => {
                await turnEnded();
                if (answer === 'yes') await until('the mark of the workflow', () => ws.ran().length > 0);
                else await wait(8_000);
            },
        });
        assert.deepEqual(ws.ran(), answer === 'yes' ? [helpers.flow] : []);
        assert.deepEqual(result.shown.map((question) => question.tool), answer === 'yes' ? ['Workflow', 'Bash'] : ['Workflow']);
        assert.deepEqual(result.problems, []);
    });
}
