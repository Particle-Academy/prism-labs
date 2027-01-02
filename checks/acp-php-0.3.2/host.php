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
$late = function () use (&$open, $pause): void {
    $open->resolve(PermissionOutcome::selected('allow_once'));
    $open = null;
    $pause(2.0);
};
$stop = null;
try {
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
            $stop = $driver->stop(0)->await();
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
    echo 'RESULT '.json_encode(['version' => Version::VERSION, 'asked' => $asked, 'ends' => $ends, 'problems' => $problems, 'id' => $id,
        'stop' => array_intersect_key($stop->toArray(), ['verified' => 1, 'empty' => 1, 'survivors' => 1])], JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n";
}
