<?php

declare(strict_types=1);

// Runs every row in a process of its own and compares it: php run.php <application>

$base = realpath($argv[1] ?? '');
if ($base === false) {
    fwrite(STDERR, "No application.\n");
    exit(2);
}
$base = strtr($base, DIRECTORY_SEPARATOR, '/');
$is = static fn (string $name): Closure => static fn (mixed $result): bool => $result === $name;
$says = static fn (string $why): Closure => static fn (mixed $result): bool => is_string($result) && str_contains($result, $why);
$both = ['look' => $is('look'), 'find' => $is('find')];
$notOffered = ['look' => $says('its tool is not offered'), 'find' => $is('find')];
$refused = ['look' => $says('Authorization decision from the host application'), 'find' => $is('find')];

// The case, with a policy, the driver, what ran and in which process, what is stored for each call, what waits for a person.
$rows = [
    ['plain', false, 'process', ['find child', 'look child'], $both, []],
    ['tool class', false, 'process', ['find child', 'look child'], $both, []],
    ['two on one line', false, 'process', ['find child', 'look here'], $both, []],
    ['inherited method', false, 'process', ['find child', 'look here'], $both, []],
    ['inherited closure', false, 'process', ['find child', 'look here'], $both, []],
    ['one asks first', false, 'process', ['look child'], ['look' => $is('look')], ['pay']],
    ['mode without it', false, 'process', ['find child'], $notOffered, []],
    ['mode that asks', false, 'process', ['find child'], ['find' => $is('find')], ['look']],
    ['plain', true, 'process', ['find here', 'look here'], $both, []],
    ['tool class', true, 'process', ['find here', 'look here'], $both, []],
    ['two on one line', true, 'process', ['find here', 'look here'], $both, []],
    ['inherited method', true, 'process', ['find here', 'look here'], $both, []],
    ['inherited closure', true, 'process', ['find here', 'look here'], $both, []],
    ['one asks first', true, 'process', ['look here'], ['look' => $is('look')], ['pay']],
    ['offer withdrawn', true, 'process', ['find here'], $notOffered, []],
    ['arguments refused', true, 'process', ['find here'], $refused, []],
    ['mode without it', true, 'process', ['find here'], $notOffered, []],
    ['mode that asks', true, 'process', ['find here'], ['find' => $is('find')], ['look']],
    ['two on one line', false, 'sync', ['find here', 'look here'], $both, []],
];

$red = 0;
foreach ($rows as [$case, $policy, $driver, $ran, $stored, $waits]) {
    $folder = 'storage/framework/checks/'.bin2hex(random_bytes(6));
    $root = $base.'/'.$folder;
    mkdir($root, 0777, true);
    touch($root.'/checks.sqlite');
    // The configuration comes from a file, so that a process the row starts has the same one.
    $environment = [...array_diff_key(getenv(), ['DB_DATABASE' => 0, 'DB_URL' => 0]), 'APP_ENV' => 'local', 'DB_CONNECTION' => 'sqlite',
        'LAB_DB_DATABASE' => $root.'/checks.sqlite', 'APP_CONFIG_CACHE' => $folder.'/config.php', 'CHECKS_ROOT' => $root, 'PRISM_BROWSER_TOKEN' => str_repeat('made-up ', 5)];
    $code = 0;
    foreach ([['config.php', $base, $policy ? '1' : '0', $driver], ['row.php', $base, $case, $policy ? '1' : '0']] as $command) {
        $command[0] = __DIR__.'/'.$command[0];
        $code = $code ?: proc_close(proc_open([PHP_BINARY, ...$command],
            [1 => ['file', $root.'/out.txt', 'w'], 2 => ['file', $root.'/err.txt', 'w']], $pipes, $base, $environment, ['bypass_shell' => true]));
    }
    $row = json_decode((string) file_get_contents($root.'/out.txt'), true);
    $good = $code === 0 && is_array($row) && $row['error'] === null && $row['ran'] === $ran && $row['waits'] === $waits
        && count($row['stored']) === count($stored);
    foreach ($good ? $stored : [] as $call => $check) {
        $good = $good && $check($row['stored'][$call] ?? null);
    }
    echo $good ? 'green ' : 'RED   ', str_pad($case.($policy ? ', policy' : '').($driver === 'sync' ? ', sync' : ''), 28), implode(', ', $row['ran'] ?? []), "\n";
    if (! $good) {
        $red++;
        foreach (['out', 'err'] as $file) {
            echo '      ', substr((string) file_get_contents($root.'/'.$file.'.txt'), 0, 1500), "\n";
        }
        echo '      exit code ', $code, "\n";
    }
}
echo PHP_VERSION, ' ', PHP_OS_FAMILY, ': ', count($rows), ' rows, ', $red, " red\n";
exit($red === 0 ? 0 : 1);
