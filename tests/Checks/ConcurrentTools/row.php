<?php

declare(strict_types=1);

// One turn of an agent with concurrent tools: php row.php <application> <case> <policy: 0|1>
// The answers of the provider are written here; there is no request to one.

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Prism\Harness\Models\ThreadMessage;
use Prism\Harness\PrismHarness;
use Prism\Harness\Sessions\Session;
use Prism\Harness\Tools\ToolAuthorizer;
use Prism\Harness\Tools\ToolRegistry;
use Prism\Prism\Tool;
use Tests\Checks\ConcurrentTools\Kept;
use Tests\Checks\ConcurrentTools\Looks;
use Tests\Checks\ConcurrentTools\LookTool;
use Tests\Checks\ConcurrentTools\Pays;
use Tests\Checks\ConcurrentTools\User;

ini_set('display_errors', 'stderr');
[, $base, $case, $policy] = $argv;
$root = getenv('CHECKS_ROOT');

require $base.'/vendor/autoload.php';
$app = require $base.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

file_put_contents($root.'/ran.txt', '');
if ($policy === '1') {
    Gate::define(ToolAuthorizer::ABILITY, static fn (?User $user, Session $session, Tool $tool): bool => ! is_file($root.'/withdrawn-'.$tool->name()));
    Gate::define(ToolAuthorizer::CALL_ABILITY, static fn (?User $user, Session $session, Tool $tool, array $arguments): bool => ($arguments['city'] ?? '') !== 'Refused');
}

Schema::create('checks_users', static function ($table): void {
    $table->id();
    $table->string('name');
    $table->timestamps();
});
Artisan::call('migrate', ['--force' => true, '--realpath' => true, '--path' => dirname((string) (new ReflectionClass(PrismHarness::class))->getFileName(), 2).'/database/migrations']);

$look = static function (string $city = ''): string {
    return Kept::ran('look');
};
$find = static function (string $city = ''): string {
    return Kept::ran('find');
};
$pay = static function (string $city = ''): string {
    return Kept::ran('pay');
};
if ($case === 'two on one line') {
    [$pay, $look] = [static fn (string $city = ''): string => Kept::ran('pay'), static fn (string $city = ''): string => Kept::ran('look')];
}
if ($case === 'inherited method') {
    $look = Looks::handler(...);
    $pay = Pays::handler(...);
}
if ($case === 'inherited closure') {
    $look = Looks::made();
    $pay = Pays::made();
}

$tool = static fn (string $name, callable $handler): Tool => (new Tool)->as($name)->for($name)->withStringParameter('city', 'City', false)->using($handler)->concurrent();
$registry = app(ToolRegistry::class);
$registry->register($case === 'tool class' ? (new LookTool)->concurrent() : $tool('look', $look));
$registry->register($tool('find', $find));
$registry->register($tool('pay', $pay));

$session = static function (): Session {
    app()->forgetInstance(PrismHarness::class);

    return app(PrismHarness::class)->for(User::query()->firstOrCreate(['name' => 'Ada']))->session('checks');
};
$calls = $case === 'one asks first' ? ['pay', 'look'] : ['look', 'find'];
$requests = 0;
Http::preventStrayRequests();
Http::fake(static function (Request $request) use (&$requests, $calls, $case, $session, $root) {
    $requests++;
    $message = ['role' => 'assistant', 'content' => 'done'];
    if ($requests === 1) {
        $message = ['role' => 'assistant', 'content' => null, 'tool_calls' => []];
        foreach ($calls as $name) {
            $city = $name === 'look' && $case === 'arguments refused' ? 'Refused' : 'Detroit';
            $message['tool_calls'][] = ['id' => $name, 'type' => 'function', 'function' => ['name' => $name, 'arguments' => json_encode(['city' => $city])]];
        }
        // What changes while the model answers.
        match ($case) {
            'mode without it' => $session()->usingMode('narrow'),
            'mode that asks' => $session()->usingMode('asks'),
            'offer withdrawn' => touch($root.'/withdrawn-look'),
            default => null,
        };
    }

    return Http::response(['id' => 'made-up', 'object' => 'chat.completion', 'model' => 'made-up',
        'choices' => [['index' => 0, 'message' => $message, 'finish_reason' => isset($message['tool_calls']) ? 'tool_calls' : 'stop']],
        'usage' => ['prompt_tokens' => 1, 'completion_tokens' => 1, 'total_tokens' => 2]]);
});

$row = ['waits' => [], 'stored' => [], 'ran' => [], 'error' => null];
try {
    $response = $session()->usingMode('wide')->send('go');
    $row['waits'] = array_values(array_map(static fn ($request): string => (string) $request->toolCallId, $response->pendingApprovals()));
} catch (Throwable $failure) {
    $row['error'] = $failure::class.': '.$failure->getMessage();
}
foreach (ThreadMessage::query()->get() as $message) {
    foreach ($message->payload['tool_results'] ?? [] as $result) {
        $row['stored'][$result['tool_call_id'] ?? $result['toolCallId']] = $result['result'] ?? null;
    }
}
foreach (file($root.'/ran.txt', FILE_IGNORE_NEW_LINES) as $line) {
    [$name, $process] = explode(' ', $line);
    $row['ran'][] = $name.((int) $process === getmypid() ? ' here' : ' child');
}
sort($row['ran']);
$row['requests'] = $requests;
echo json_encode($row, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES), "\n";
