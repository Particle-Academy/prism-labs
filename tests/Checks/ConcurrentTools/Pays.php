<?php

declare(strict_types=1);

namespace Tests\Checks\ConcurrentTools;

use Closure;

class Pays
{
    public static function handler(string $city = ''): string
    {
        return static::work();
    }

    public static function made(): Closure
    {
        return static function (string $city = ''): string {
            return static::work();
        };
    }

    public static function work(): string
    {
        return Kept::ran('pay');
    }
}
