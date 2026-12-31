<?php

declare(strict_types=1);

namespace Tests\Checks\ConcurrentTools;

class Looks extends Pays
{
    public static function work(): string
    {
        return Kept::ran('look');
    }
}
