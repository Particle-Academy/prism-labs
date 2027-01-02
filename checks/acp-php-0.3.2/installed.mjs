// node installed.mjs <vendor folder of the package> <checkout of the candidate>: what composer installed is the commit, byte for byte.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
const [vendor, checkout] = process.argv.slice(2);
const git = (folder, ...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
if (existsSync(join(vendor, '.git'))) {
    // A sibling checkout: its own commit, with nothing changed.
    const same = git(vendor, 'rev-parse', 'HEAD') === git(checkout, 'rev-parse', 'HEAD') && git(vendor, 'status', '--porcelain') === '';
    console.log(`a sibling checkout, ${same ? 'at the candidate, unchanged' : 'NOT the candidate'}`);
    process.exit(same ? 0 : 1);
}
// The blob ids of the commit itself: a checkout may have other line ends on Windows.
const blobs = new Map(execFileSync('git', ['-C', checkout, 'ls-tree', '-r', '-z', 'HEAD'], { encoding: 'utf8' }).split(String.fromCharCode(0)).filter(Boolean).map((line) => [line.slice(line.indexOf('\t') + 1), line.split(' ')[2].slice(0, 40)]));
const files = readdirSync(vendor, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name).slice(join(vendor).length + 1).split(sep).join('/'));
const id = (bytes) => createHash('sha1').update(`blob ${bytes.length}${String.fromCharCode(0)}`).update(bytes).digest('hex');
const other = files.filter((file) => blobs.get(file) !== id(readFileSync(join(vendor, file))));
const missing = [...blobs.keys()].filter((file) => /^(src|bin|resources)[/]/.test(file) && !files.includes(file));
console.log(`${files.length} files installed, ${other.length} differ from the commit, ${missing.length} missing`);
if (files.length < 50 || other.length > 0 || missing.length > 0) { console.log([...other, ...missing].join('\n')); process.exit(1); }
