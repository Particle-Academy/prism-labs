<?php

declare(strict_types=1);

namespace Tests\Checks\ConcurrentTools;

use Illuminate\Database\Eloquent\Model;

class User extends Model
{
    protected $table = 'checks_users';

    protected $guarded = [];
}
