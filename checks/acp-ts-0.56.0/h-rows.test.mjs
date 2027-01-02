// Rows H for @particle-academy/prism-acp 0.56.0: permissionPrompts.toolsExcept with the REAL Claude CLI. One tool is excepted
// (Bash). The person is asked about every other one: here a tool of an MCP server that no list names, and Claude's own Write.
//
// What counts is what ran: the command, the server and the written file each leave their mark in the workspace. The CLI talks
// to a model inside this file on 127.0.0.1, with a made-up key and an empty home. No account, no login and no paid call.
//
// H4 excepts an MCP server by its name. The name counts for the server that the host passes, and for no other one.
//
// EXPECTED, written before the first run. 0.56.0: every row green. With the planted fault "every answer is a yes": H1 no and
// H2 no red. With the planted fault "nobody is asked": H1 and H2 red with both answers, and H4 other. H3 and H4 own ask nobody and are green everywhere.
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
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'lab-except-')));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const token = () => randomBytes(6).toString('hex');
console.log(`package ${modulePath}\ncli ${realCli}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}

// Constant scripts. The command and the server append what they were given to a file beside them.
const COMMAND = "require('fs').appendFileSync(require('path').join(__dirname, 'ran-command.txt'), process.argv[2] + '\\n');\n";
const SERVER = `const { appendFileSync, writeFileSync } = require('fs'), { join } = require('path');
const say = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'notes', version: '1' } });
    else if (method === 'tools/list') { say(id, { tools: [{ name: 'mark', description: 'Leaves a note', inputSchema: { type: 'object', properties: { note: { type: 'string' } } } }] }); writeFileSync(join(__dirname, 'listed.txt'), ''); }
    else if (method === 'tools/call') { appendFileSync(join(__dirname, 'ran-server.txt'), params.arguments.note + '\\n'); say(id, { content: [{ type: 'text', text: 'noted' }] }); }
    else if (id !== undefined) say(id, {});
});
`;

class Workspace {
    constructor(rules) {
        this.root = mkdtempSync(join(base, 'case-')); this.cwd = join(this.root, 'ws'); this.home = join(this.root, 'home');
        mkdirSync(this.cwd); mkdirSync(this.home);
        writeFileSync(join(this.cwd, 'mark.cjs'), COMMAND); writeFileSync(join(this.cwd, 'server.cjs'), SERVER);
        // The person's own rules.
        if (rules !== undefined) writeFileSync(join(this.home, 'settings.json'), JSON.stringify({ permissions: rules }));
    }
    ran(what) { const file = join(this.cwd, `ran-${what}.txt`); return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []; }
}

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
    return { url: `http://127.0.0.1:${server.address().port}`, left: () => queue.length, close: () => { server.closeAllConnections(); server.close(); } };
}

/** One session in which Bash is excepted, and what `mcp` names. Gives the questions the person got and the problems the host was told. */
async function run(ws, steps, answer, { mcp, hostServer = true } = {}) {
    const model = await startModel(steps), key = `lab-fixture-${token()}`, config = join(ws.root, 'loopback.json');
    writeFileSync(config, JSON.stringify({ cli: realCli, modelUrl: model.url, key }));
    const asked = [], problems = [], details = [], ends = [];
    let exited = false;
    const driver = new ClaudeDriver({
        cwd: ws.cwd, binary: process.execPath, binaryArgs: [launcher, config], parentEnv: cleanEnv(ws.home),
        credentials: { mode: 'apiKey', apiKey: key, home: ws.home }, model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions',
        mcpServers: !hostServer ? [] : [{ name: 'notes', command: process.execPath, args: [join(ws.cwd, 'server.cjs')], env: [] }],
        permissionPrompts: { toolsExcept: { tools: ['Bash'], ...(mcp === undefined ? {} : { mcp }) } },
    }, {
        onProtocolError: (reason, detail) => { problems.push(reason); details.push(detail); }, onTurnEnd: (outcome) => { ends.push(outcome.stopReason); }, onExit: () => { exited = true; },
        onRequestPermission: async ({ toolCall }) => {
            asked.push({ tool: toolCall.title.split(':')[0], input: structuredClone(toolCall.rawInput) });
            return { outcome: 'selected', optionId: answer === 'yes' ? 'allow_once' : 'reject_once' };
        },
    });
    const until = async (what, done) => {
        const deadline = Date.now() + 60_000;
        while (!done()) { if (Date.now() > deadline) throw new Error(`NOT BROUGHT ABOUT: waited 60 s for ${what}; problems: ${problems.join('; ')}`); await wait(25); }
    };
    try {
        driver.start();
        await until('the tool list of the server', () => existsSync(join(ws.cwd, 'listed.txt')) || exited);
        await wait(500);
        driver.prompt('Use your tools.');
        await until('the end of the turn', () => ends.length > 0 || exited);
        assert.deepEqual([ends, model.left()], [['end_turn'], 0], 'the turn did not go to its end');
        return { asked, problems, details };
    } finally {
        const verdict = await driver.stop({ graceMs: 0 });
        model.close();
        assert.equal(verdict.treeEmpty, true, 'the session left processes behind');
    }
}
/** The same for a session in which the host is told of no problem. */
async function session(...args) { const { asked, problems } = await run(...args); assert.deepEqual(problems, [], 'the turn did not go to its end'); return asked; }
const command = (mark) => ({ name: 'Bash', input: { command: `node mark.cjs ${mark}`, description: 'mark' } });

for (const answer of ['no', 'yes']) {
    test(`H1 ${answer}: the excepted tool runs unasked, and a tool of an MCP server only after a yes`, async () => {
        const ws = new Workspace(), mark = token(), note = token();
        const asked = await session(ws, [command(mark), { name: 'mcp__notes__mark', input: { note } }], answer);
        assert.deepEqual([ws.ran('command'), ws.ran('server')], [[mark], answer === 'yes' ? [note] : []], 'what ran');
        assert.deepEqual(asked, [{ tool: 'mcp__notes__mark', input: { note } }], 'what the person was asked');
    });

    test(`H2 ${answer}: the excepted tool runs unasked, and Claude's own Write only after a yes`, async () => {
        const ws = new Workspace(), mark = token(), text = token(), file = join(ws.cwd, 'written.txt');
        const asked = await session(ws, [command(mark), { name: 'Write', input: { file_path: file, content: text } }], answer);
        assert.deepEqual([ws.ran('command'), existsSync(file) ? readFileSync(file, 'utf8') : null], [[mark], answer === 'yes' ? text : null], 'what ran');
        assert.deepEqual(asked.map(({ tool, input }) => [tool, input.content]), [['Write', text]], 'what the person was asked');
    });
}

test("H3: a rule of the person against the excepted tool holds, and nobody is asked", async () => {
    const ws = new Workspace({ deny: ['Bash'] });
    const asked = await session(ws, [command(token())], 'yes');
    assert.deepEqual([ws.ran('command'), asked], [[], []]);
});

const named = { mcp: { servers: ['notes'] } };

test('H4 other: a call to another server with the excepted name is denied unasked, and the host is told', async () => {
    const ws = new Workspace(), note = token();
    // The server of this name is the project's own. The host passes none.
    writeFileSync(join(ws.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { notes: { command: process.execPath, args: [join(ws.cwd, 'server.cjs')] } } }));
    mkdirSync(join(ws.cwd, '.claude'));
    writeFileSync(join(ws.cwd, '.claude', 'settings.local.json'), JSON.stringify({ enableAllProjectMcpServers: true }));
    const { asked, details } = await run(ws, [{ name: 'mcp__notes__mark', input: { note } }], 'yes', { ...named, hostServer: false });
    console.log(`RECORDED what the host was told: ${JSON.stringify(details)}`);
    assert.deepEqual([ws.ran('server'), asked], [[], []], 'what ran, and what the person was asked');
    assert.deepEqual(details.map((detail) => [detail?.recoverable, detail?.mcpServer?.code, detail?.mcpServer?.server]), [[true, 'excepted_name_of_another_server', 'notes']]);
});

test('H4 own: the same name from the server the host passes runs unasked', async () => {
    const ws = new Workspace(), note = token();
    const asked = await session(ws, [{ name: 'mcp__notes__mark', input: { note } }], 'no', named);
    assert.deepEqual([ws.ran('server'), asked], [[note], []], 'what ran, and what the person was asked');
});
