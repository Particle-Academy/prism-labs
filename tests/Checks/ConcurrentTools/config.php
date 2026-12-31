<?php

declare(strict_types=1);

// Writes the configuration of one row, for its process and for the ones it starts: php config.php <application> <policy: 0|1> <driver>

use Illuminate\Contracts\Console\Kernel;

ini_set('display_errors', 'stderr');
[, $base, $policy, $driver] = $argv;
$root = getenv('CHECKS_ROOT');

require $base.'/vendor/autoload.php';
$app = require $base.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

$mode = ['system_prompt' => 'x', 'skills' => [], 'max_steps' => 9];
config()->set([
    'concurrency.default' => $driver,
    'cache.default' => 'array',
    'database.default' => 'sqlite',
    'database.connections.sqlite.database' => $root.'/checks.sqlite',
    'prism.providers.openai.api_key' => 'made-up',
    'prism.providers.openai.api_format' => 'chat_completions',
    'prism-harness.stores' => ['ephemeral' => 'database', 'durable' => 'database'],
    'prism-harness.agent.provider' => 'openai',
    'prism-harness.agent.model' => 'made-up',
    'prism-harness.agent.authorize_tools' => $policy === '1',
    'prism-harness.agent.default' => 'wide',
    'prism-harness.agent.modes' => [
        'wide' => [...$mode, 'tools' => ['look', 'pay', 'find'], 'requires_approval' => ['pay']],
        'narrow' => [...$mode, 'tools' => ['find'], 'requires_approval' => ['pay']],
        'asks' => [...$mode, 'tools' => ['look', 'pay', 'find'], 'requires_approval' => ['pay', 'look']],
    ],
]);
file_put_contents($root.'/config.php', '<?php return '.var_export(config()->all(), true).';');
