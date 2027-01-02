// G rows: an ACP agent in a process of its own, as a host starts one: serve() over its input and output, with g-cli.mjs behind it.
// Arguments: <module of the package> <config.json for g-cli.mjs> <home>.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [module, config, home] = process.argv.slice(2);
const { ClaudeDriver, serve } = await import(pathToFileURL(module).href);
serve({
    input: process.stdin, output: process.stdout,
    driverFactory: (options, events) => new ClaudeDriver({
        ...options, binary: process.execPath, binaryArgs: [resolve(import.meta.dirname, 'g-cli.mjs'), config], parentEnv: { ...process.env },
        credentials: { mode: 'apiKey', apiKey: 'lab-fixture-scripted', home },
    }, events),
});
