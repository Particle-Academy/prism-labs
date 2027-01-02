// Rows D for @particle-academy/prism-acp 0.56.0: the host cancels a running prompt, and the agent finishes the turn normally all
// the same. The prompt ends as cancelled and `raw` keeps the agent's own word. If Codex refuses the interrupt, the turn that then
// completes stays end_turn. Both agents are played by scripted-agents.mjs through the package's own process start.
//
// EXPECTED, written before the first run. 0.56.0: every row green. 0.51.0: D1 before, D1 after, D2 before and D2 after red,
// because the cancelled prompt is reported as end_turn; D2 refused green.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const [modulePath, framesDir] = ['LAB_PRISM_ACP_MODULE', 'FRAMES_DIR'].map((name) => { assert.ok(process.env[name], name); return resolve(process.env[name]); });
const { ClaudeDriver, CodexDriver } = await import(pathToFileURL(modulePath).href);
mkdirSync(framesDir, { recursive: true });
const base = mkdtempSync(join(tmpdir(), 'lab-d-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const brought = (ok, what) => assert.ok(ok, `NOT BROUGHT ABOUT: ${what}`);
console.log(`package ${modulePath}`);

function cleanEnv(home) {
    const env = {};
    for (const name of ['PATH', 'Path', 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramData', 'LANG']) if (process.env[name] !== undefined) env[name] = process.env[name];
    return { ...env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, CODEX_HOME: home, TEMP: home, TMP: home, TMPDIR: home };
}
const AGENTS = {
    claude: {
        Driver: ClaudeDriver, raw: 'end_turn', options: (home) => ({ credentials: { mode: 'apiKey', apiKey: 'lab-fixture-scripted', home } }),
        started: (frame) => frame.type === 'command_lifecycle' && frame.state === 'started',
        interrupt: (frame) => frame.request?.subtype === 'interrupt', finished: (frame) => frame.type === 'result',
        answer: (frame, asked) => frame.type === 'control_response' && frame.response.request_id === asked.request_id,
    },
    codex: {
        Driver: CodexDriver, raw: 'completed', options: () => ({}),
        started: (frame) => frame.method === 'turn/started',
        interrupt: (frame) => frame.method === 'turn/interrupt', finished: (frame) => frame.method === 'turn/completed',
        answer: (frame, asked) => frame.id === asked.id && frame.method === undefined,
    },
};

for (const [row, agent, order] of [['D1 before', 'claude', 'before'], ['D1 after', 'claude', 'after'], ['D2 before', 'codex', 'before'], ['D2 after', 'codex', 'after'], ['D2 refused', 'codex', 'refused']]) {
    test(`${row}: ${agent} finishes a cancelled turn ${order === 'refused' ? 'after it refused the interrupt' : `${order} its answer to the interrupt`}`, async () => {
        const kind = AGENTS[agent], root = mkdtempSync(join(base, 'case-')), cwd = join(root, 'ws'), home = join(root, 'home'); mkdirSync(cwd); mkdirSync(home);
        const frames = join(root, 'frames.jsonl'), config = join(root, 'config.json'); writeFileSync(config, JSON.stringify({ agent, order, frames }));
        const passed = () => (existsSync(frames) ? readFileSync(frames, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line)) : []);
        const ends = [], problems = [];
        const until = async (what, done) => { const end = Date.now() + 40_000; while (!done()) { if (Date.now() > end) throw new Error(`NOT BROUGHT ABOUT: waited 40 s for ${what}: ${JSON.stringify({ ends, problems })}`); await wait(20); } };
        const driver = new kind.Driver({ cwd, binary: process.execPath, binaryArgs: [resolve(import.meta.dirname, 'scripted-agents.mjs'), config], parentEnv: cleanEnv(home), ...kind.options(home) }, {
            onProtocolError: (reason) => { problems.push(reason); }, onTurnEnd: ({ stopReason, isError, raw }) => { ends.push({ stopReason, isError, raw }); }, onExit: () => { ends.push('exit'); },
        });
        try {
            driver.start(); driver.prompt('first');
            await until('the start of the first turn', () => passed().some(({ dir, frame }) => dir === 'out' && kind.started(frame)));
            await wait(300);
            brought(ends.length === 0, 'the first turn had ended before the cancel');
            let refused = false;
            await driver.cancel().catch(() => { refused = true; });
            await until('the end of the first prompt', () => ends.length > 0);
            await wait(300);
            driver.prompt('second');
            await until('the end of the second prompt', () => ends.length > 1);
            await wait(500);

            const all = passed(), asked = all.findIndex(({ dir, frame }) => dir === 'in' && kind.interrupt(frame));
            brought(asked > -1, 'no interrupt reached the agent');
            const place = (which) => all.findIndex(({ dir, frame }, i) => i > asked && dir === 'out' && which(frame));
            const answered = place((frame) => kind.answer(frame, all[asked].frame)), finished = place(kind.finished);
            brought(answered > -1 && finished > -1 && (order === 'before' ? finished < answered : answered < finished), 'the answer and the end of the turn did not come in the order of this row');
            console.log(`ROW-NOTE ${row}: raw=${ends[0].raw} refused=${refused} first=${ends[0].stopReason}`);
            assert.equal(refused, order === 'refused', 'cancel() has to reject exactly when the interrupt was refused');
            assert.deepEqual(ends, [
                { stopReason: order === 'refused' ? 'end_turn' : 'cancelled', isError: false, raw: kind.raw },
                { stopReason: 'end_turn', isError: false, raw: kind.raw },
            ]);
            assert.deepEqual(problems, []);
        } finally {
            const verdict = await driver.stop({ graceMs: 0 });
            // The scripted frames hold no path and no key; the host's own frames do, so only their kind is kept.
            writeFileSync(join(framesDir, `${row.replaceAll(' ', '-')}.jsonl`), passed().map(({ at, dir, frame }) => JSON.stringify(dir === 'out' ? { at, dir, frame } : { at, dir, type: frame.type, method: frame.method, id: frame.id, request: frame.request?.subtype }) + '\n').join(''));
            assert.equal(verdict.treeEmpty, true, 'the session left processes behind');
        }
    });
}
