<?php

declare(strict_types=1);

namespace Tests\Checks\ConcurrentTools;

/** The file in which every handler writes its name and its process. */
final class Kept
{
    public static function ran(string $name): string
    {
        file_put_contents(getenv('CHECKS_ROOT').'/ran.txt', $name.' '.getmypid()."\n", FILE_APPEND | LOCK_EX);

        return $name;
    }
}
