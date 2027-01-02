// node consumer.mjs <folder> <checkout of the candidate> <commit>: a composer project that installs exactly this commit as 0.3.2.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [folder, checkout, commit] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('a full commit is required');
const { name, type, license, require, autoload, bin } = JSON.parse(readFileSync(join(checkout, 'composer.json'), 'utf8'));
const dist = { type: 'zip', url: `https://codeload.github.com/Particle-Academy/prism-acp/zip/${commit}`, reference: commit };
mkdirSync(folder);
writeFileSync(join(folder, 'composer.json'), JSON.stringify({
    repositories: [{ type: 'package', package: { name, version: '0.3.2', type, license, require, autoload, bin, dist } }, { packagist: false }],
    require: { [name]: '0.3.2' }, config: { 'allow-plugins': false },
}, null, 4));
