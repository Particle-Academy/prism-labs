<?php

declare(strict_types=1);

// One session of ClaudeDriver, as an app runs it. Reads a JSON file with the case and prints one JSON line with what the app saw.
use Prism\Acp\Agent\DriverEvents;
use Prism\Acp\Agent\PermissionOutcome;
use Prism\Acp\Agent\TurnOutcome;
use Prism\Acp\Async\Deferred;
use Prism\Acp\Async\Loop;
use Prism\Acp\Claude\ClaudeDriver;
use Prism\Acp\Claude\ClaudeDriverOptions;
use Prism\Acp\Credentials\ProviderCredentials;
use Prism\Acp\Version;

$case = json_decode((string) file_get_contents($argv[1]), true, flags: JSON_THROW_ON_ERROR);
require $case['autoload'];

$loop = new Loop;
$asked = $problems = $ends = [];
$exited = false;
$open = null;
$answer = 'no';
$driver = new ClaudeDriver(new ClaudeDriverOptions(
    cwd: $case['cwd'], binary: $case['node'], binaryArgs: [$case['launcher'], $case['launcherConfig']], parentEnv: getenv(),
    resumeSessionId: $case['resume'], permissionMode: 'bypassPermissions', model: 'claude-sonnet-5-5', permissionPrompts: $case['tools'],
    credentials: new ProviderCredentials('apiKey', $case['key'], $case['home']), permissionTimeoutSeconds: 60,
), new DriverEvents(
    onRequestPermission: function (array $request) use (&$asked, &$open, &$answer, $loop): Deferred {
        $asked[] = ['tool' => explode(':', (string) $request['toolCall']['title'])[0], 'input' => $request['toolCall']['rawInput']];
        $given = new Deferred($loop);
        if ($answer === 'open') {
            $open = $given;
        } else {
            $given->resolve(PermissionOutcome::selected($answer === 'yes' ? 'allow_once' : 'reject_once'));
        }

        return $given;
    },
    onTurnEnd: function (TurnOutcome $outcome) use (&$ends): void {
        $ends[] = $outcome->stopReason;
    },
    onProtocolError: function (string $problem) use (&$problems): void {
        $problems[] = $problem;
    },
    onExit: function () use (&$exited, &$exitAt): void {
        $exited = true;
        $exitAt = microtime(true);
    },
), $loop);

$until = function (string $what, Closure $done) use ($loop, &$problems): void {
    $deadline = microtime(true) + 60;
    $loop->run(fn (): bool => $done() || microtime(true) >= $deadline);
    if (! $done()) {
        throw new RuntimeException("waited 60 s for {$what}; problems: ".implode('; ', $problems));
    }
};
// A timer of its own: without one the loop waits for the next other event, or ends when nothing else is left.
$pause = function (float $seconds) use ($until, $loop): void {
    $over = false;
    $loop->delay($seconds, function () use (&$over): void {
        $over = true;
    });
    $until('a pause', function () use (&$over): bool {
        return $over;
    });
};
// Every process below this one, by number and start time, as Windows lists them: nothing the package says is used.
$below = function (): array {
    $from = microtime(true);
    echo 'LIST of the processes begins '.gmdate('H:i:s')."\n";
    $list = [];
    $query = proc_open(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "{0} {1} {2} {3}" -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.Ticks, $_.Name }'],
        [0 => ['file', 'NUL', 'r'], 1 => ['pipe', 'w'], 2 => ['file', 'NUL', 'w']], $pipes, options: ['bypass_shell' => true]);
    $own = proc_get_status($query)['pid'];
    foreach (explode("\n", trim((string) stream_get_contents($pipes[1]))) as $line) {
        [$id, $parent, $ticks, $name] = explode(' ', trim($line), 4);
        $list[$id] = [$parent, "{$id} {$ticks}", strtolower($name)];
    }
    proc_close($query);
    echo 'LIST of the processes ends '.gmdate('H:i:s').', '.round(microtime(true) - $from, 1)." s\n";
    if (! isset($list[getmypid()])) {
        throw new RuntimeException('the list of processes does not hold this one');
    }
    $found = [];
    $all = [];
    foreach ($list as $id => [$parent, $key, $name]) {
        $all[$key] = $name;
        for ($at = (string) $id, $steps = 0; isset($list[$at]) && $steps < 50; $at = $list[$at][0], $steps++) {
            if ($id !== $own && $at !== (string) $id && $at === (string) getmypid()) {
                $found[$key] = ['id' => $id, 'parent' => (int) $parent, 'name' => $name];
            }
            if ($at === (string) $own) {
                break;
            }
        }
    }

    return [$found, $all];
};
/** Watches these processes from a process of its own, because stop() may keep this one busy. Writes when each one is gone. */
$watch = function (array $processes) use ($case): string {
    $file = dirname($case['cwd']).DIRECTORY_SEPARATOR.'gone.txt';
    $ids = implode(',', array_column($processes, 'id'));
    $script = '$left = @('.$ids.'); $now = { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }; $end = (& $now) + 150000; Write-Output ready; '
        .'while ($left.Count -gt 0 -and (& $now) -lt $end) { $here = @([Diagnostics.Process]::GetProcesses() | ForEach-Object { $_.Id }); $at = & $now; '
        .'foreach ($id in $left) { if ($here -notcontains $id) { Write-Output ("gone {0} {1}" -f $id, $at) } }; '
        .'$left = @($left | Where-Object { $here -contains $_ }); Start-Sleep -Milliseconds 100 }';
    $GLOBALS['watcher'] = proc_open(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', $script],
        [0 => ['file', 'NUL', 'r'], 1 => ['file', $file, 'w'], 2 => ['file', 'NUL', 'w']], $pipes, options: ['bypass_shell' => true]);
    for ($i = 0; $i < 600 && ! str_contains((string) file_get_contents($file), 'ready'); $i++) {
        usleep(50_000);
    }

    return $file;
};
$tree = $exitAt = null;
$late = function () use (&$open, $pause): void {
    $open->resolve(PermissionOutcome::selected('allow_once'));
    $open = null;
    $pause(2.0);
};
$stop = null;
try {
    // What this process has below it before the session starts, its own console for example, is not of the session.
    $own = $case['whileOpen'] === 'stop' ? $below()[0] : [];
    $driver->start();
    foreach ($case['prompts'] as ['text' => $text, 'answer' => $answer]) {
        $before = count($ends);
        $driver->prompt($text);
        $until('the end of the turn or a question', function () use (&$ends, &$exited, &$open, $before): bool {
            return count($ends) > $before || $exited || $open !== null;
        });
        if ($open === null) {
            continue;
        }
        $pause(0.3);
        if ($case['whileOpen'] === 'stop') {
            $before = array_diff_key($below()[0], $own);
            $file = $watch($before);
            $from = microtime(true);
            $settling = $driver->stop(0);
            $called = microtime(true);
            $stop = $settling->await();
            $returned = microtime(true);
            [, $all] = $below();
            $names = [];
            foreach ($before as $one) {
                $names[$one['id']] = match (true) {
                    str_starts_with($one['name'], 'prism-acp-supervisor') => $one['parent'] === getmypid() ? 'supervisor' : 'hook guard',
                    $one['name'] === 'php.exe' => 'hook', $one['name'] === 'claude.exe' => 'CLI', $one['name'] === 'node.exe' => 'launcher',
                    default => $one['name'],
                };
            }
            $seconds = ['stop() called' => round($called - $from, 2), 'stop() settled' => round($returned - $from, 2), 'onExit' => $exitAt === null ? null : round($exitAt - $from, 2)];
            usleep(500_000);
            foreach (explode("\n", trim((string) file_get_contents($file))) as $line) {
                if (preg_match('/^gone ([0-9]+) ([0-9]+)/', $line, $gone) === 1) {
                    $seconds[$names[(int) $gone[1]].' '.$gone[1].' gone'] = round((int) $gone[2] / 1000 - $from, 2);
                }
            }
            $tree = ['own' => array_column($own, 'name'), 'before' => array_column($before, 'name'),
                'left' => array_column(array_intersect_key($before, $all), 'name'), 'seconds' => $seconds];
            proc_terminate($GLOBALS['watcher']);
            $late();
            break;
        }
        $driver->cancel()->await();
        $until('the end of the cancelled turn', function () use (&$ends, &$exited, $before): bool {
            return count($ends) > $before || $exited;
        });
        $late();
    }
} catch (Throwable $error) {
    $problems[] = 'HOST: '.$error->getMessage();
} finally {
    $id = $driver->cliSessionId();
    $ending = microtime(true);
    $stop ??= $driver->stop(0)->await();
    $ending = round(microtime(true) - $ending, 2);
    echo 'RESULT '.json_encode(['version' => Version::VERSION, 'asked' => $asked, 'ends' => $ends, 'problems' => $problems, 'id' => $id, 'tree' => $tree, 'lastStop' => $ending,
        'stop' => array_intersect_key($stop->toArray(), ['verified' => 1, 'empty' => 1, 'survivors' => 1])], JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n";
}
