// An ACP agent in a process of its own, as a host starts one: serve() over its input and output, with the REAL Claude CLI behind it.
// Arguments: <module of the package> <config.json for shim-frames.mjs> <home>. It writes "agent ended" to stderr when Claude has gone.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [module, config, home] = process.argv.slice(2), { key } = JSON.parse(readFileSync(config, 'utf8'));
const { ClaudeDriver, serve } = await import(pathToFileURL(module).href);
serve({
    input: process.stdin, output: process.stdout,
    driverFactory: (options, events) => new ClaudeDriver({
        ...options, binary: process.execPath, binaryArgs: [resolve(import.meta.dirname, 'shim-frames.mjs'), config], parentEnv: { ...process.env },
        credentials: { mode: 'apiKey', apiKey: key, home }, model: 'claude-sonnet-5-5', permissionMode: 'bypassPermissions',
    }, { ...events, onExit: (code, signal) => { process.stderr.write('agent ended\n'); events.onExit?.(code, signal); } }),
});
