// G rows: a scripted Claude CLI, no model and no account. It answers every prompt with the frames of a file, one write each.
// Arguments: <config.json> <the agent's own arguments>. config: { turn }, a file with one frame on each line. The ids of the
// session and of the prompt become the ones of this run, because the driver gives a result only to the prompt it names.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const { turn } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const frames = readFileSync(turn, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line));
const say = (frame) => { process.stdout.write(JSON.stringify(frame) + '\n'); };
const session_id = '00000000-0000-4000-8000-000000000001';
createInterface({ input: process.stdin }).on('line', (line) => {
    const frame = JSON.parse(line);
    if (frame.request?.subtype === 'initialize') {
        say({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: { models: [], claude_code_version: '2.1.354' } } });
        say({ type: 'system', subtype: 'init', session_id, tools: [], mcp_servers: [] });
    } else if (frame.type === 'user') {
        say({ type: 'command_lifecycle', command_uuid: frame.uuid, state: 'started' });
        for (const one of frames) say({ ...one, session_id, ...(one.type === 'result' ? { user_message_uuid: frame.uuid, user_message_uuids: [frame.uuid] } : {}) });
    }
}).on('close', () => process.exit(0));
