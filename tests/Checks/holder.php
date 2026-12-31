<?php

// Temporary, for the checks branch only. Holds one session on the database of the claim check.
// close: ends it two seconds after the PHPUnit report is written.   stay: never ends it by itself.
declare(strict_types=1);

$mode = $argv[1];
$open = static fn (string $name): PDO => new PDO('pgsql:host=127.0.0.1;port=5432;dbname='.$name.';sslmode=disable',
    'prism_ci_cost', 'g246-ci-only', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$say = static function (string $what): void {
    printf("%.1f holder: %s".PHP_EOL, microtime(true), $what);
};
$admin = $open('postgres');
$end = microtime(true) + 240;
do {
    usleep(20000);
    $name = $admin->query("SELECT datname FROM pg_database WHERE starts_with(datname::text, 'g260_native_claim_')")->fetchColumn();
} while ($name === false && microtime(true) < $end);
$session = $open((string) $name);
$say('session open on '.$name);
$report = dirname(__DIR__, 2).'/native-postgres-claim-junit.xml';
while (microtime(true) < $end) {
    clearstatcache();
    if ($mode === 'close' && is_file($report) && filesize($report) > 0) {
        sleep(2);
        $session = null;
        $say('session closed by the holder');
        exit(0);
    }
    try {
        $session->query('SELECT 1')->fetchColumn();
    } catch (PDOException) {
        $say('session ended by the server');
        exit(0);
    }
    usleep(50000);
}
$say('time is up');
exit(1);
