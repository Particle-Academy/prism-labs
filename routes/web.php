<?php

use App\Http\Controllers\Lab\AcpController;
use App\Http\Controllers\Lab\AgentConversationController;
use App\Http\Controllers\Lab\AgentReadinessController;
use App\Http\Controllers\Lab\BenchmarkController;
use App\Http\Controllers\Lab\CapabilityController;
use App\Http\Controllers\Lab\ChatController;
use App\Http\Controllers\Lab\ClaudeAccountController;
use App\Http\Controllers\Lab\CockpitController;
use App\Http\Controllers\Lab\CompactionProbeController;
use App\Http\Controllers\Lab\ConsensusController;
use App\Http\Controllers\Lab\DocsLabController;
use App\Http\Controllers\Lab\DriftController;
use App\Http\Controllers\Lab\EvidenceController;
use App\Http\Controllers\Lab\HumanPlusFixtureController;
use App\Http\Controllers\Lab\ModelPolicyController;
use App\Http\Controllers\Lab\OwnerSessionController;
use App\Http\Controllers\Lab\PolicyBenchmarkController;
use App\Http\Controllers\Lab\ProviderProbeController;
use App\Http\Controllers\Lab\RsiRunRoomController;
use App\Http\Controllers\Lab\RunIntentController;
use App\Http\Controllers\Lab\SessionPreflightController;
use App\Http\Controllers\Lab\TaskListController;
use App\Http\Controllers\Lab\TeamController;
use App\Http\Controllers\Lab\TelemetryController;
use App\Http\Controllers\Lab\TestSuiteController;
use App\Http\Controllers\Lab\ThreadController;
use App\Http\Middleware\EnsurePrismLabIsLocal;
use App\Http\Middleware\RequireApprovedRun;
use App\Http\Middleware\RequireCouncilOwner;
use App\Http\Middleware\RequireLabOwner;
use ChangeCouncil\Facades\Council;
use Illuminate\Support\Facades\Route;

// Everything here is the Lab. There is no public surface to separate it from,
// which is the reason this application was split out of the docs site: the
// Lab holds provider credentials and runs real generations, and it shared a
// deployment with a site that serves the internet.
//
// The local-only guard and the environment check both stay anyway. This app
// is not deployed, and the guard is what keeps that true by construction
// rather than by intention.
Route::redirect('/', '/lab');

if (app()->environment('local')) {
    Route::middleware(EnsurePrismLabIsLocal::class)->group(function (): void {
        Route::get('/runs/{run}', [RsiRunRoomController::class, 'show'])
            ->middleware([RequireLabOwner::class, 'throttle:60,1'])->name('lab.rsi-runs.show');
        Route::get('/runs/{run}/evidence', [RsiRunRoomController::class, 'export'])
            ->middleware([RequireLabOwner::class, 'throttle:30,1'])->name('lab.rsi-runs.export');
        // Every Council page, read API, feed and owner action shares the same
        // stable owner ID/email boundary. Package routes remain opt-in only.
        Council::routes(['middleware' => [RequireLabOwner::class, RequireCouncilOwner::class, 'throttle:60,1']]);

        Route::get('/lab/owner', [OwnerSessionController::class, 'show'])->name('lab.owner');
        Route::post('/lab/owner/login', [OwnerSessionController::class, 'login'])->name('lab.owner.login');
        Route::post('/lab/owner/logout', [OwnerSessionController::class, 'logout'])->name('lab.owner.logout');
        Route::middleware(RequireLabOwner::class)->group(function (): void {
            Route::get('/lab/run-intents', [RunIntentController::class, 'index'])->middleware('throttle:60,1')->name('lab.run-intents.index');
            Route::post('/lab/run-intents', [RunIntentController::class, 'store'])->middleware('throttle:20,1')->name('lab.run-intents.store');
            Route::post('/lab/run-intents/{intent}/approve', [RunIntentController::class, 'approve'])->name('lab.run-intents.approve');
            Route::post('/lab/run-intents/{intent}/go', [RunIntentController::class, 'go'])->name('lab.run-intents.go');
            Route::post('/lab/run-intents/{intent}/revoke', [RunIntentController::class, 'revoke'])->name('lab.run-intents.revoke');
        });
        Route::get('/lab', CockpitController::class)->name('lab.cockpit');
        Route::get('/lab/preflight', SessionPreflightController::class)->middleware('throttle:30,1')->name('lab.preflight');
        Route::get('/lab/provider-probes', [ProviderProbeController::class, 'show'])->name('lab.provider-probes');
        Route::post('/lab/provider-probes/research', [ProviderProbeController::class, 'research'])->middleware([RequireApprovedRun::class, 'throttle:6,1'])->name('lab.provider-probes.research');
        Route::post('/lab/provider-probes/fetch', [ProviderProbeController::class, 'fetch'])->middleware('throttle:6,1')->name('lab.provider-probes.fetch');
        Route::post('/lab/provider-probes/cache', [ProviderProbeController::class, 'cache'])->middleware([RequireApprovedRun::class, 'throttle:3,1'])->name('lab.provider-probes.cache');
        Route::inertia('/lab/diagnostics', 'Lab/Diagnostics')->name('lab.diagnostics');
        Route::get('/lab/consensus', [ConsensusController::class, 'show'])->name('lab.consensus');
        Route::post('/lab/consensus', [ConsensusController::class, 'store'])->middleware([RequireApprovedRun::class, 'throttle:6,1'])->name('lab.consensus.store');
        Route::post('/lab/consensus/{run}/review', [ConsensusController::class, 'review'])->middleware([RequireLabOwner::class, 'throttle:10,1'])->name('lab.consensus.review');
        // Closing a run nobody will synthesise is a real outcome, not the
        // absence of one — and it is the outcome that files the 0L saying the
        // agent calls were spent and nothing was concluded from them.
        Route::post('/lab/consensus/{run}/abandon', [ConsensusController::class, 'abandon'])->middleware([RequireLabOwner::class, 'throttle:10,1'])->name('lab.consensus.abandon');
        Route::get('/lab/evidence', [EvidenceController::class, 'show'])->name('lab.evidence');
        Route::post('/lab/evidence/send', [EvidenceController::class, 'send'])->middleware([RequireApprovedRun::class, 'throttle:10,1'])->name('lab.evidence.send');
        Route::post('/lab/evidence/close', [EvidenceController::class, 'close'])->middleware([RequireLabOwner::class, 'throttle:30,1'])->name('lab.evidence.close');
        // The team board. The roster is fetched separately from the page render
        // because probing means one network call per addressable lane, and a
        // lane that is down would otherwise hold the whole page behind its
        // timeout. A dead agent should cost one card, not the board.
        Route::get('/lab/team', [TeamController::class, 'show'])->name('lab.team');
        Route::get('/lab/team/roster', [TeamController::class, 'roster'])->name('lab.team.roster');
        Route::get('/lab/team/readiness', AgentReadinessController::class)->middleware('throttle:30,1')->name('lab.team.readiness');

        // The harness ports, exercised end to end in BOTH languages. Fetched
        // separately from the page for the same reason the roster is: two
        // network calls, and a down lane would hold the board behind a timeout.
        Route::get('/lab/team/harness', [TeamController::class, 'harness'])->name('lab.team.harness');

        // The six satellite ports, exercised the same way. A separate route
        // from the harness one on purpose: they are separate claims, and a
        // family that breaks should cost its own panel rather than both.
        Route::get('/lab/team/ecosystem', [TeamController::class, 'ecosystem'])->name('lab.team.ecosystem');

        // Asking Prism is slow — it delegates, and a teammate may reason for a
        // while — so it gets a looser throttle than the page routes.
        // Hands one 0L to the coding agent in this workspace, over Genie's MCP.
        // Throttled hard: the value of that channel is that a message arriving
        // there is worth reading, and that survives exactly as long as they stay
        // rare.
        Route::post('/lab/team/nudge', [TeamController::class, 'nudge'])
            ->middleware([RequireApprovedRun::class, 'throttle:6,1'])
            ->name('lab.team.nudge');

        Route::post('/lab/team/ask', [TeamController::class, 'ask'])
            ->middleware([RequireApprovedRun::class, 'throttle:20,1'])
            ->name('lab.team.ask');

        // Agent task lists, dogfooded. Two routes because they are two
        // different costs: the property board is in-process and free, and the
        // live agent lane calls a provider. Neither runs on page load — a
        // probe that spends money while a page paints spends it on every
        // refresh.
        Route::get('/lab/tasks', [TaskListController::class, 'show'])->name('lab.tasks');
        Route::post('/lab/tasks/probe', [TaskListController::class, 'probe'])->middleware('throttle:20,1')->name('lab.tasks.probe');
        Route::post('/lab/tasks/agent', [TaskListController::class, 'agent'])->middleware([RequireApprovedRun::class, 'throttle:6,1'])->name('lab.tasks.agent');

        // One agent turn for an EXTERNAL policy-adherence benchmark to drive.
        // The benchmark owns the conversation, the environment and the score;
        // this owns only "what does Prism do next". No throttle: a benchmark
        // run is hundreds of turns back to back, and rate-limiting it would
        // measure our middleware rather than the agent.
        Route::post('/lab/benchmarks/policy-turn', [PolicyBenchmarkController::class, 'turn'])->middleware(RequireApprovedRun::class)->name('lab.benchmarks.policy-turn');

        Route::get('/lab/chat', [ChatController::class, 'show'])->name('lab.chat');
        Route::post('/lab/chat', [ChatController::class, 'run'])->middleware([RequireApprovedRun::class, 'throttle:10,1'])->name('lab.chat.run');
        Route::get('/lab/agent', [AgentConversationController::class, 'show'])->name('lab.agent.show');
        Route::post('/lab/agent', [AgentConversationController::class, 'send'])->middleware([RequireApprovedRun::class, 'throttle:20,1'])->name('lab.agent.send');
        // Polled while a turn runs, so its throttle is far higher than the
        // others and its handler is one primary-key read. The turn itself is on
        // a queue; this is only how the answer is collected.
        Route::get('/lab/agent/turn/{turn}', [AgentConversationController::class, 'turn'])->middleware('throttle:240,1')->name('lab.agent.turn');
        Route::post('/lab/agent/clear', [AgentConversationController::class, 'clear'])->middleware([RequireLabOwner::class, 'throttle:20,1'])->name('lab.agent.clear');
        // A spoken turn. Throttled harder than a typed one because it costs
        // three provider calls rather than one — transcribe, answer, speak.
        Route::post('/lab/agent/voice', [AgentConversationController::class, 'voice'])->middleware([RequireApprovedRun::class, 'throttle:10,1'])->name('lab.agent.voice');
        // The PHP ACP agent (particle-academy/prism-acp), driven by the Lab as an
        // ACP client. The turn runs on a queue, as the Overseer's does; the page
        // polls the row the job writes.
        Route::get('/lab/acp', [AcpController::class, 'show'])->name('lab.acp');
        Route::post('/lab/acp', [AcpController::class, 'send'])->middleware([RequireApprovedRun::class, 'throttle:10,1'])->name('lab.acp.send');
        Route::get('/lab/acp/turn/{turn}', [AcpController::class, 'turn'])->middleware('throttle:240,1')->name('lab.acp.turn');
        // Claude accounts for the Lab's Claude launches (prism-acp's claudeAccounts API). Owner-only, POST + CSRF for
        // every change; the sign-in runs on the overseer queue and the page polls its state.
        Route::middleware(RequireLabOwner::class)->group(function (): void {
            Route::get('/lab/accounts', [ClaudeAccountController::class, 'show'])->middleware('throttle:60,1')->name('lab.accounts');
            Route::post('/lab/accounts', [ClaudeAccountController::class, 'store'])->middleware('throttle:10,1')->name('lab.accounts.store');
            Route::post('/lab/accounts/check', [ClaudeAccountController::class, 'check'])->middleware('throttle:30,1')->name('lab.accounts.check');
            Route::post('/lab/accounts/active', [ClaudeAccountController::class, 'activate'])->middleware('throttle:30,1')->name('lab.accounts.active');
            Route::get('/lab/accounts/{account}/login', [ClaudeAccountController::class, 'login'])->middleware('throttle:240,1')->name('lab.accounts.login');
            Route::post('/lab/accounts/{account}/login', [ClaudeAccountController::class, 'signIn'])->middleware('throttle:10,1')->name('lab.accounts.sign-in');
            Route::post('/lab/accounts/{account}/login/cancel', [ClaudeAccountController::class, 'cancel'])->middleware('throttle:30,1')->name('lab.accounts.cancel');
            Route::post('/lab/accounts/{account}/logout', [ClaudeAccountController::class, 'signOut'])->middleware('throttle:10,1')->name('lab.accounts.sign-out');
            Route::post('/lab/accounts/{account}/shared', [ClaudeAccountController::class, 'shared'])->middleware('throttle:10,1')->name('lab.accounts.shared');
        });
        Route::get('/lab/capabilities', [CapabilityController::class, 'status'])->name('lab.capabilities');
        Route::get('/lab/human-plus-fixture', [HumanPlusFixtureController::class, 'show'])->name('lab.human-plus-fixture');
        Route::post('/lab/capabilities/browser', [CapabilityController::class, 'openBrowser'])->middleware([RequireLabOwner::class, 'throttle:10,1'])->name('lab.capabilities.browser.open');
        Route::delete('/lab/capabilities/browser', [CapabilityController::class, 'closeBrowser'])->middleware([RequireLabOwner::class, 'throttle:10,1'])->name('lab.capabilities.browser.close');
        Route::post('/lab/capabilities/human-plus', [CapabilityController::class, 'attachHumanPlus'])->middleware([RequireLabOwner::class, 'throttle:10,1'])->name('lab.capabilities.human-plus.attach');
        Route::delete('/lab/capabilities/human-plus', [CapabilityController::class, 'detachHumanPlus'])->middleware([RequireLabOwner::class, 'throttle:10,1'])->name('lab.capabilities.human-plus.detach');
        Route::get('/lab/tests', [TestSuiteController::class, 'show'])->name('lab.tests');
        Route::post('/lab/tests', [TestSuiteController::class, 'run'])->middleware([RequireApprovedRun::class, 'throttle:10,1'])->name('lab.tests.run');
        Route::get('/lab/threads', [ThreadController::class, 'show'])->name('lab.threads');
        // Read-only: the provider watcher's files plus at most three cached,
        // unauthenticated GitHub calls. Throttled for GitHub's 60/hour, not cost.
        Route::get('/lab/drift', [DriftController::class, 'show'])->middleware('throttle:30,1')->name('lab.drift');
        // G-316: the docs-agent lab. Free scripted runs only; the live lane is
        // approved here (run-intents) and run by `lab:docs-run --approved-run`.
        Route::get('/lab/docs', [DocsLabController::class, 'show'])->middleware('throttle:30,1')->name('lab.docs');
        Route::middleware(RequireLabOwner::class)->group(function (): void {
            Route::post('/lab/docs/scripted', [DocsLabController::class, 'scripted'])->middleware('throttle:6,1')->name('lab.docs.scripted');
            Route::get('/lab/docs/runs/{run}/{scenario}/{artefact}', [DocsLabController::class, 'artefact'])
                ->whereUuid('run')->where('scenario', '[A-Z][0-9]')->where('artefact', '[a-z]+[.](docx|json)')
                ->middleware('throttle:60,1')->name('lab.docs.artefact');
        });
        Route::get('/lab/telemetry', [TelemetryController::class, 'show'])->name('lab.telemetry');
        Route::get('/lab/models', [ModelPolicyController::class, 'show'])->name('lab.models');
        Route::post('/lab/models/refresh', [ModelPolicyController::class, 'refresh'])->middleware('throttle:5,1')->name('lab.models.refresh');
        Route::post('/lab/models', [ModelPolicyController::class, 'update'])->middleware([RequireLabOwner::class, 'throttle:20,1'])->name('lab.models.update');
        Route::get('/lab/benchmarks', [BenchmarkController::class, 'show'])->name('lab.benchmarks');
        Route::get('/lab/benchmarks/specs/{spec}', [BenchmarkController::class, 'specification'])->name('lab.benchmark-specs.show');
        Route::get('/lab/benchmarks/runs/{run}', [BenchmarkController::class, 'runRoom'])->name('lab.benchmark-runs.show');
        Route::get('/lab/benchmarks/runs/{run}/lanes/{lane}', [BenchmarkController::class, 'lane'])->name('lab.benchmark-lanes.show');
        Route::get('/lab/benchmarks/runs/{run}/lanes/{lane}/file', [BenchmarkController::class, 'laneFile'])->name('lab.benchmark-lanes.file');
        Route::get('/lab/benchmarks/runs/{run}/lanes/{lane}/media', [BenchmarkController::class, 'laneMedia'])->name('lab.benchmark-lanes.media');
        Route::post('/lab/benchmarks', [BenchmarkController::class, 'store'])->middleware('throttle:10,1')->name('lab.benchmarks.store');
        Route::post('/lab/benchmarks/{spec}/request-approval', [BenchmarkController::class, 'requestApproval'])->middleware('throttle:10,1')->name('lab.benchmarks.request-approval');
        Route::post('/lab/benchmarks/{spec}/approve', [BenchmarkController::class, 'approve'])->middleware([RequireLabOwner::class, 'throttle:10,1'])->name('lab.benchmarks.approve');
        Route::post('/lab/benchmarks/{spec}/launch', [BenchmarkController::class, 'launch'])->middleware([RequireApprovedRun::class, 'throttle:3,1'])->name('lab.benchmarks.launch');
        Route::post('/lab/benchmarks/runs/{run}/stop', [BenchmarkController::class, 'stop'])
            ->middleware([RequireLabOwner::class, 'throttle:6,1'])
            ->name('lab.benchmark-runs.stop');
        Route::delete('/lab/benchmarks/runs/{run}', [BenchmarkController::class, 'destroy'])
            ->middleware([RequireLabOwner::class, 'throttle:12,1'])
            ->name('lab.benchmark-runs.destroy');
        Route::delete('/lab/benchmarks/runs', [BenchmarkController::class, 'clear'])
            ->middleware([RequireLabOwner::class, 'throttle:6,1'])
            ->name('lab.benchmark-runs.clear');
        Route::get('/lab/benchmarks/export', [BenchmarkController::class, 'export'])->name('lab.benchmarks.export');

        // The compaction probe: does a Prism guarantee survive the context
        // window being compacted? Throttled hard because each press drives a
        // real multi-round agent loop against a live provider -- which is the
        // only way compaction actually happens.
        Route::post('/lab/benchmarks/compaction-probe', [CompactionProbeController::class, 'store'])
            ->middleware([RequireApprovedRun::class, 'throttle:3,1'])
            ->name('lab.benchmarks.compaction-probe');

        // The other half: is an evicted turn still reachable? Throttled harder
        // because it drives roughly twenty live turns per press -- two arms of
        // ten -- and both arms are required for the result to mean anything.
        Route::post('/lab/benchmarks/compaction-recall', [CompactionProbeController::class, 'recall'])
            ->middleware([RequireApprovedRun::class, 'throttle:2,1'])
            ->name('lab.benchmarks.compaction-recall');

        // And the harder half of that half: what does a SUMMARY lose? Same
        // twenty turns, plus a summarising model call on every compacting turn
        // in both arms, so it is the most expensive press on the page.
        Route::post('/lab/benchmarks/summary-loss', [CompactionProbeController::class, 'summaryLoss'])
            ->middleware([RequireApprovedRun::class, 'throttle:2,1'])
            ->name('lab.benchmarks.summary-loss');
    });
}
