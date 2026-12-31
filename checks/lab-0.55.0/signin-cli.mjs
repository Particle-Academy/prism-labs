// Sign-in rows: a stand-in for the Claude CLI. Arguments: <state folder> <plan> auth login|status. It gives made-up links to
// $BROWSER, prints made-up links and reads a made-up code. No network, no account.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { CODE, OPENER, PRINTED, WRONG } from './signin-links.mjs';

const [state, plan, , command] = process.argv.slice(2), signedIn = join(process.env.CLAUDE_CONFIG_DIR, 'signed-in');
if (command === 'status') {
    const yes = existsSync(signedIn);
    console.log(JSON.stringify(yes ? { loggedIn: true, authMethod: 'claude.ai' } : { loggedIn: false, authMethod: 'none' }));
    process.exit(yes ? 0 : 1);
}
const note = (entry) => appendFileSync(join(state, 'cli.jsonl'), `${JSON.stringify(entry)}\n`), sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
note({ pid: process.pid });
writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, '.claude.json'), '{}');
const print = (text) => new Promise((done) => { process.stdout.write(text, done); });
const visit = (link) => print(`Opening browser to sign in\u2026\nIf the browser didn't open, visit: ${link}\nPaste code here if prompted > `);
const open = (link) => new Promise((done) => {
    const browser = process.env.BROWSER;
    (process.platform === 'win32' ? spawn(`"${browser}" "${link}"`, { shell: true, stdio: 'ignore', windowsHide: true }) : spawn(browser, [link], { stdio: 'ignore' })).on('close', done);
});
const code = async () => { note({ code: await new Promise((done) => { createInterface({ input: process.stdin }).once('line', done); }) === CODE }); };

if (plan === 'link last') { await visit(OPENER); await sleep(4_500); await open(OPENER); await sleep(600_000); }
await open(OPENER);
if (plan === 'code') { await visit(PRINTED); await code(); writeFileSync(signedIn, ''); process.exit(0); }
// The browser on this machine returns the sign-in: the host says so with a file.
if (plan === 'browser') { await visit(PRINTED); while (!existsSync(join(state, 'returned'))) await sleep(50); writeFileSync(signedIn, ''); process.exit(0); }
if (plan === 'wrong host') await visit(WRONG);
if (plan === 'folder') { await sleep(400); process.chdir(state); rmSync(dirname(process.env.BROWSER), { recursive: true, force: true }); await visit(PRINTED); }
// plan 'silent': nothing is printed.
await sleep(600_000);
