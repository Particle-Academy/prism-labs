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
    onExit: function () use (&$exited): void {
        $exited = true;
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
    $list = [];
    $query = proc_open(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "{0} {1} {2} {3}" -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.Ticks, $_.Name }'],
        [0 => ['file', 'NUL', 'r'], 1 => ['pipe', 'w'], 2 => ['file', 'NUL', 'w']], $pipes, options: ['bypass_shell' => true]);
    $own = proc_get_status($query)['pid'];
    foreach (explode("\n", trim((string) stream_get_contents($pipes[1]))) as $line) {
        [$id, $parent, $ticks, $name] = explode(' ', trim($line), 4);
        $list[$id] = [$parent, "{$id} {$ticks}", strtolower($name)];
    }
    proc_close($query);
    if (! isset($list[getmypid()])) {
        throw new RuntimeException('the list of processes does not hold this one');
    }
    $found = [];
    $all = [];
    foreach ($list as $id => [$parent, $key, $name]) {
        $all[$key] = $name;
        for ($at = (string) $id, $steps = 0; isset($list[$at]) && $steps < 50; $at = $list[$at][0], $steps++) {
            if ($id !== $own && $at !== (string) $id && $at === (string) getmypid()) {
                $found[$key] = $name;
            }
            if ($at === (string) $own) {
                break;
            }
        }
    }

    return [$found, $all];
};
$tree = null;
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
            $at = [microtime(true)];
            $before = array_diff_key($below()[0], $own);
            $at[] = microtime(true);
            $stop = $driver->stop(0)->await();
            $at[] = microtime(true);
            [, $all] = $below();
            $at[] = microtime(true);
            $tree = ['own' => array_values($own), 'before' => array_values($before), 'left' => array_values(array_intersect_key($before, $all)),
                'seconds' => ['list' => round($at[1] - $at[0], 1), 'stop' => round($at[2] - $at[1], 1), 'list again' => round($at[3] - $at[2], 1)]];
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
    $stop ??= $driver->stop(0)->await();
    echo 'RESULT '.json_encode(['version' => Version::VERSION, 'asked' => $asked, 'ends' => $ends, 'problems' => $problems, 'id' => $id, 'tree' => $tree,
        'stop' => array_intersect_key($stop->toArray(), ['verified' => 1, 'empty' => 1, 'survivors' => 1])], JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n";
}
