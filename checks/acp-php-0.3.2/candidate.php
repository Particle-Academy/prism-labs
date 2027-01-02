<?php

declare(strict_types=1);

// php candidate.php <commit> <composer.json of the candidate> --lock|--source
// Puts one exact commit of prism-acp in the place of the release the Lab uses. Only in CI, on this branch.
if (getenv('GITHUB_ACTIONS') !== 'true' && getenv('CANDIDATE_TRY') !== '1') {
    throw new RuntimeException('restricted to isolated CI');
}
[, $commit, $package, $mode] = $argv;
$read = fn (string $file): array => json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR);
$swap = function (string $text, string $from, string $to, int $times): string {
    if (substr_count($text, $from) !== $times) {
        throw new RuntimeException("expected {$times} times: {$from}");
    }

    return str_replace($from, $to, $text);
};
/** Composer's own content-hash. */
$hash = function (array $manifest): string {
    $keys = ['name', 'version', 'require', 'require-dev', 'conflict', 'replace', 'provide', 'minimum-stability', 'prefer-stable', 'repositories', 'extra'];
    $relevant = array_intersect_key($manifest, array_flip($keys));
    if (isset($manifest['config']['platform'])) {
        $relevant['config']['platform'] = $manifest['config']['platform'];
    }
    ksort($relevant);

    return md5(json_encode($relevant, JSON_THROW_ON_ERROR));
};
$old = $read('scripts/acp-release.json');
$new = ['version' => '0.3.2', 'tag' => 'v0.3.2', 'source_sha' => $commit];
if (preg_match('/^[a-f0-9]{40}$/D', $commit) !== 1) {
    throw new RuntimeException('a full commit is required');
}
file_put_contents('scripts/acp-release.json', json_encode($new, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR)."\n");
if ($mode === '--lock') {
    $before = $hash($read('composer.json'));
    $manifest = $swap((string) file_get_contents('composer.json'), '"particle-academy/prism-acp": "'.$old['version'].'"', '"particle-academy/prism-acp": "0.3.2"', 1);
    file_put_contents('composer.json', $manifest);
    $lock = (string) file_get_contents('composer.lock');
    $entry = array_values(array_filter($read('composer.lock')['packages'], fn (array $one): bool => $one['name'] === 'particle-academy/prism-acp'))[0];
    foreach (['require', 'autoload', 'bin'] as $key) {
        $ours = $entry[$key];
        $theirs = $read($package)[$key];
        if (! array_is_list($ours)) {
            ksort($ours);
            ksort($theirs);
        }
        if ($ours !== $theirs) {
            throw new RuntimeException("{$key} of the package has changed: the lock entry needs more than another commit");
        }
    }
    $lock = $swap($lock, $old['source_sha'], $commit, 3);
    $from = "\"name\": \"particle-academy/prism-acp\",\n            \"version\": \"v{$old['version']}\"";
    $lock = $swap($lock, $from, str_replace($old['version'], '0.3.2', $from), 1);
    $lock = $swap($lock, '"content-hash": "'.$before.'"', '"content-hash": "'.$hash($read('composer.json')).'"', 1);
    file_put_contents('composer.lock', $lock);
}
echo "prism-acp 0.3.2 at {$commit} ({$mode})\n";
