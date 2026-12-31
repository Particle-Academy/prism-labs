<?php

declare(strict_types=1);

namespace Tests\Checks\ConcurrentTools;

use Prism\Prism\Tool;

class LookTool extends Tool
{
    public function __construct()
    {
        parent::__construct();

        $this->as('look')->for('look')->withStringParameter('city', 'City', false)->using($this);
    }

    public function __invoke(string $city = ''): string
    {
        return Kept::ran('look');
    }
}
