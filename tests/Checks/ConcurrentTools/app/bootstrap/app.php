<?php

declare(strict_types=1);

use Illuminate\Foundation\Application;
use Prism\Harness\PrismHarnessServiceProvider;
use Prism\Prism\PrismServiceProvider;

foreach (['bootstrap/cache', 'storage/framework/views', 'storage/logs'] as $folder) {
    is_dir(dirname(__DIR__).'/'.$folder) || mkdir(dirname(__DIR__).'/'.$folder, 0777, true);
}

return Application::configure(basePath: dirname(__DIR__))->withExceptions()
    ->withProviders([PrismServiceProvider::class, PrismHarnessServiceProvider::class])->create();
