<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lab;

use App\Benchmarks\BenchmarkDesigner;
use App\Benchmarks\BenchmarkFuse;
use App\Benchmarks\BenchmarkPreflight;
use App\Benchmarks\BenchmarkWork;
use App\Benchmarks\BenchmarkWorkflow;
use App\Benchmarks\FrozenTestDefinition;
use App\Benchmarks\LaneWorkspace;
use App\Benchmarks\RsiInstruments;
use App\Benchmarks\RsiRunEvidence;
use App\Http\Controllers\Controller;
use App\Jobs\CallTheRunJob;
use App\Lab\BenchmarkStore;
use App\Lab\InstalledVersions;
use App\Lab\OwnerIdentity;
use App\Learnings\Learning;
use App\Learnings\LearningStore;
use App\Learnings\Severity;
use App\Models\BenchmarkCommentary;
use App\Models\BenchmarkLane;
use App\Models\BenchmarkRun;
use App\Models\BenchmarkScore;
use App\Models\BenchmarkSpec;
use App\Models\CompactionProbeRun;
use App\Models\EvalMetric;
use App\Models\EvalRun;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Throwable;

final class BenchmarkController extends Controller
{
    public function show(BenchmarkStore $benchmarks): Response
    {
        return Inertia::render('Lab/Benchmarks', [
            'version' => InstalledVersions::prism(),
            'packages' => InstalledVersions::all(),
            'specs' => BenchmarkSpec::query()->latest()->limit(20)->get(),
            'runs' => BenchmarkRun::query()->with('spec')->latest()->limit(20)->get(),
            'providerAggregateCount' => $benchmarks->all()->count(),
            // The compaction probe's history. Shown on this page rather than
            // its own, because "can the ecosystem be trusted while the window
            // shrinks" is a benchmark question, and burying it somewhere else
            // is how it stops being looked at.
            'compactionRuns' => CompactionProbeRun::query()->latest()->limit(10)->get(),
            // G-393: the latest imported, attestation-verified harness-benchmark run.
            'harnessBench' => $this->harnessBench(),
        ]);
    }

    /** @return array<string, mixed>|null */
    private function harnessBench(): ?array
    {
        $run = EvalRun::query()->with('metrics')->latest('id')->first();
        if ($run === null) {
            return null;
        }

        return [
            'ftq_id' => $run->ftq_id, 'model' => $run->model, 'reasoning_effort' => $run->reasoning_effort,
            'harness_version' => $run->harness_version, 'spent_usd' => $run->spent_usd, 'cap_usd' => $run->cap_usd,
            'workflow_run_id' => $run->workflow_run_id, 'verified_at' => $run->attestation_verified_at->toIso8601String(),
            'rows' => $run->metrics->sortBy(['benchmark', 'neutral'])->values()->map(fn (EvalMetric $metric): array => [
                'benchmark' => $metric->benchmark, 'arm' => $metric->arm, 'neutral' => $metric->neutral,
                'score' => $metric->summary['score'] ?? null, 'attempts' => $metric->summary['attempts'] ?? 0,
                'usd_per_solved' => $metric->summary['usd_per_solved'] ?? null,
                'tokens_per_attempt' => $metric->summary['tokens_per_attempt'] ?? null,
                'cache_read_share' => $metric->summary['cache_read_share'] ?? null,
                'steps_per_attempt' => $metric->summary['steps_per_attempt'] ?? null,
                'pass_hat_k' => $metric->summary['pass_hat_k'] ?? null,
                'delta' => $metric->delta['delta'] ?? null,
                'shared_tasks' => isset($metric->delta['shared_tasks']) ? count($metric->delta['shared_tasks']) : null,
            ])->all(),
        ];
    }

    public function runRoom(BenchmarkRun $run): Response
    {
        if ($run->spec->archetype === FrozenTestDefinition::ARCHETYPE) {
            return app(RsiRunRoomController::class)->show(request(), $run, app(RsiRunEvidence::class));
        }
        $run->load(['spec', 'lanes.receipts']);
        $workflowIds = $run->lanes->pluck('workflow_run_id')->filter()->values();
        $queued = $run->lanes->where('status', 'queued')->count();
        $running = $run->lanes->where('status', 'running')->values();
        $oldestJob = DB::table('jobs')->where('queue', 'default')->min('available_at');
        $queueAge = is_numeric($oldestJob) ? max(0, now()->timestamp - (int) $oldestJob) : null;

        // Each lane carries when it was last heard from, so the page can say
        // whether an agent is WORKING or STUCK. Without it a lane reads
        // "Agent is working" from the second it is claimed until the moment it
        // fails, and the two states are indistinguishable — which is exactly
        // how a six-minute lane that had already stopped producing looked.
        $this->attachHeartbeats($run->lanes);

        $settled = $run->lanes->whereIn('status', ['completed', 'failed', 'cancelled'])->count();
        $worker = match (true) {
            $running->isNotEmpty() => [
                'state' => 'active',
                // Named by POSITION, not by what is left behind it. "0 lane(s)
                // remain queued" is true of the last lane of ten and of a run
                // with one lane, and tells a reader neither how far along the
                // run is nor how much is left.
                'message' => sprintf(
                    'Lane %d of %d running on %s · %s. %d finished, %d still queued.',
                    $running->first()->ordinal, $run->lanes->count(),
                    $running->first()->provider, $running->first()->model,
                    $settled, $queued,
                ),
            ],
            $queued > 0 && $queueAge !== null && $queueAge >= 15 => [
                'state' => 'stalled',
                'message' => sprintf('No worker has claimed the queue for %d seconds. %d of %d lanes are done and the run is not progressing.', $queueAge, $settled, $run->lanes->count()),
            ],
            $queued > 0 => [
                'state' => 'starting',
                'message' => 'Lane workspaces are ready. Waiting briefly for the workflow worker to claim the first lane.',
            ],
            default => ['state' => 'settled', 'message' => 'No lane is waiting for the workflow worker.'],
        };

        // The page does NOT drive the commentary. `CallTheRunJob` keeps its own
        // cadence from the moment the run is launched, so the broadcast is a
        // record of the run rather than a record of somebody watching it.
        //
        // It used to be dispatched from here, and that was wrong twice over:
        // close the tab and the run went unnarrated, and when the site returned
        // 502 the ticker stopped mid-run with nothing to distinguish that from
        // a quiet stretch. The page only reads what the overseer has already
        // said.
        return Inertia::render('Lab/RunRoom', [
            'run' => $run,
            'worker' => $worker,
            'results' => $this->results($run),
            'learning' => $this->learning($run),
            'commentary' => BenchmarkCommentary::query()
                ->where('benchmark_run_id', $run->id)
                ->orderBy('id')->limit(200)->get(['id', 'line', 'created_at']),
            'flows' => DB::table('fancy_flow_workflow_runs')->whereIn('id', $workflowIds)->get([
                'id', 'run_key', 'status', 'awaiting_node', 'awaiting_kind', 'error', 'created_at', 'updated_at',
            ])->keyBy('id'),
            'nodes' => DB::table('fancy_flow_workflow_run_nodes')->whereIn('run_key', function ($query) use ($workflowIds): void {
                $query->select('run_key')->from('fancy_flow_workflow_runs')->whereIn('id', $workflowIds);
            })->orderBy('updated_at')->get([
                'run_key', 'node_id', 'status', 'attempts', 'error', 'claimed_at', 'completed_at', 'updated_at',
            ]),
        ]);
    }

    /**
     * What each lane actually PRODUCED.
     *
     * A completed lane submits a digest-bound Proof-of-Working — the artifact
     * it built, the checks it claims, its own 0Learning — plus at least one
     * independently checkable receipt, because it fails closed without one.
     * None of that was ever shown. The Run Room displayed how a lane was going
     * and then, when it finished, nothing at all: the page that exists to make
     * a benchmark legible went blank at the moment it had something to say.
     *
     * `score` is deliberately reported as absent rather than as zero. Nothing
     * in the Lab computes one yet — `ProofRecorder` accepts a score and no
     * caller passes it — and a "0" on screen would be read as a verdict rather
     * than as a gap.
     *
     * @return list<array<string, mixed>>
     */
    private function results(BenchmarkRun $run): array
    {
        return $run->lanes
            ->filter(fn (BenchmarkLane $lane): bool => is_array($lane->proof) && isset($lane->proof['checks']))
            ->map(fn (BenchmarkLane $lane): array => [
                'lane_id' => $lane->id,
                'ordinal' => $lane->ordinal,
                'provider' => $lane->provider,
                'model' => $lane->model,
                'status' => $lane->status,
                'scored' => $lane->score !== null,
                'score' => $lane->score,
                'scoring_reason' => $lane->score === null ? $lane->activities()->whereIn('kind', ['scoring.started', 'scoring.deferred', 'scoring.unavailable'])->reorder('id', 'desc')->value('summary') : null,
                'dimensions' => BenchmarkScore::query()->where('benchmark_lane_id', $lane->id)
                    ->orderByDesc('weight')->get(['dimension', 'weight', 'score', 'justification', 'cited_receipt'])->all(),
                'working_artifact' => $lane->proof['working_artifact'] ?? null,
                'spec_digest' => $lane->proof['spec_digest'] ?? null,
                'zero_learning' => $lane->proof['zero_learning'] ?? null,
                'checks' => is_array($lane->proof['checks'] ?? null) ? $lane->proof['checks'] : [],
                'receipts' => $lane->receipts->map(fn ($receipt): array => [
                    'id' => $receipt->id,
                    'kind' => $receipt->kind,
                    'digest' => $receipt->digest,
                    'payload' => $receipt->payload,
                ])->values()->all(),
            ])->values()->all();
    }

    /**
     * The 0Learning this run filed, if it has settled.
     *
     * Every terminal run files one — including the ones that produced nothing,
     * which are the most worth reading. It was written to disk and to the
     * database and then shown on no page belonging to the run that produced it.
     *
     * @return array<string, mixed>|null
     */
    private function learning(BenchmarkRun $run): ?array
    {
        if (! is_string($run->learning_ref) || $run->learning_ref === '') {
            return null;
        }

        $learning = Learning::query()->where('ref', $run->learning_ref)->first();

        return $learning === null ? null : [
            'ref' => $learning->ref,
            'title' => $learning->title,
            'severity' => $learning->severity->value,
            'severity_label' => $learning->severity->label(),
            'what_was_learned' => $learning->what_was_learned,
            'evidence' => $learning->evidence,
            'why_it_matters' => $learning->why_it_matters,
            'what_should_change' => $learning->what_should_change,
            'path' => $learning->path,
        ];
    }

    /**
     * Stamp each lane with the last moment anything was recorded for it.
     *
     * Read from BOTH stores: `benchmark_lane_activities` carries the narrated
     * milestones and `lab_operations` carries the tool calls, and an agent deep
     * in a build emits the second for minutes without emitting the first. Using
     * activities alone would report a busy lane as silent.
     *
     * @param  Collection<int, BenchmarkLane>  $lanes
     */
    private function attachHeartbeats($lanes): void
    {
        $ids = $lanes->pluck('id');
        $activity = DB::table('benchmark_lane_activities')->whereIn('benchmark_lane_id', $ids)
            ->groupBy('benchmark_lane_id')->pluck(DB::raw('max(created_at)'), 'benchmark_lane_id');
        $operations = DB::table('lab_operations')->whereIn('benchmark_lane_id', $ids)
            ->groupBy('benchmark_lane_id')->pluck(DB::raw('max(started_at)'), 'benchmark_lane_id');

        foreach ($lanes as $lane) {
            $latest = collect([$activity[$lane->id] ?? null, $operations[$lane->id] ?? null])
                ->filter()->map(fn ($value): string => (string) $value)->max();

            $lane->setAttribute('last_seen_at', $latest);
        }
    }

    /**
     * INCREMENTAL by default. The caller says what it already has and gets
     * back only what is newer.
     *
     * This endpoint used to re-send 500 activities, 500 operations AND a full
     * workspace listing every three seconds, almost all of it identical to the
     * previous poll. Genie serves this site through a SINGLE php-cgi worker
     * (`php_fastcgi 127.0.0.1:<port>`), so one request at a time is the whole
     * site's capacity — and a request costing 0.55-1.0s every 3s, alongside the
     * page's own 5s poll, kept that worker saturated for the length of a run.
     * When it fell behind, Caddy had nothing to queue against and answered 502.
     *
     * The fix is not a longer interval, which would only make a live run less
     * live. It is to stop re-sending what the client already has.
     */
    public function lane(Request $request, BenchmarkRun $run, BenchmarkLane $lane, LaneWorkspace $workspace): JsonResponse
    {
        abort_if($run->spec->archetype === FrozenTestDefinition::ARCHETYPE, 404);
        abort_unless($lane->benchmark_run_id === $run->id, 404);

        $input = $request->validate([
            'since_activity' => ['nullable', 'integer', 'min:0'],
            'since_operation' => ['nullable', 'date'],
            'files' => ['nullable', 'in:0,1'],
        ]);

        $sinceActivity = $input['since_activity'] ?? null;
        $sinceOperation = $input['since_operation'] ?? null;

        $activities = $lane->activities()
            ->when($sinceActivity !== null, fn ($query) => $query->where('id', '>', $sinceActivity))
            ->orderBy('id')->limit(500)->get();

        // Cursored on `started_at`, NOT on the key. `lab_operations.id` is a
        // random UUID v4 — `b7595171…` then `2ae5301f…` — so "everything after
        // this id" is meaningless and would drop or duplicate rows at random.
        //
        // The cursor is INCLUSIVE (`>=`) because several operations routinely
        // share a second: four tool calls landed on 15:01:10 in one run, and an
        // exclusive bound would have silently dropped three of them. That
        // re-sends the boundary second, so the client de-duplicates by id —
        // cheap, and it cannot lose a row, which the alternative can.
        $operations = DB::table('lab_operations')->where('benchmark_lane_id', $lane->id)
            ->when($sinceOperation !== null, fn ($query) => $query->where('started_at', '>=', $sinceOperation))
            ->orderBy('started_at')->limit(500)->get()->map(function ($operation) {
                if (is_string($operation->metadata)) {
                    $decoded = json_decode($operation->metadata, true);
                    $operation->metadata = is_array($decoded) ? $decoded : null;
                }

                return $operation;
            });

        // The workspace tree is the expensive part and the slowest to change.
        // The client asks for it on first load and when it has reason to think
        // a file appeared, not on every tick.
        $wantsFiles = ($input['files'] ?? '1') === '1';

        return response()->json([
            'lane' => $lane,
            'activities' => $activities,
            'operations' => $operations,
            'files' => $wantsFiles ? $workspace->files($lane) : null,
            // Says how to merge: a full reply replaces, an incremental one
            // appends. Without it the client cannot tell an empty incremental
            // reply from a workspace that genuinely has nothing in it.
            'incremental' => $sinceActivity !== null || $sinceOperation !== null,
        ]);
    }

    public function laneFile(Request $request, BenchmarkRun $run, BenchmarkLane $lane, LaneWorkspace $workspace): JsonResponse
    {
        abort_if($run->spec->archetype === FrozenTestDefinition::ARCHETYPE, 404);
        abort_unless($lane->benchmark_run_id === $run->id, 404);
        $input = $request->validate(['path' => ['required', 'string', 'max:1000']]);

        return response()->json($workspace->read($lane, $input['path']));
    }

    public function laneMedia(Request $request, BenchmarkRun $run, BenchmarkLane $lane, LaneWorkspace $workspace): BinaryFileResponse
    {
        abort_if($run->spec->archetype === FrozenTestDefinition::ARCHETYPE, 404);
        abort_unless($lane->benchmark_run_id === $run->id, 404);
        $input = $request->validate(['path' => ['required', 'string', 'max:1000']]);
        $media = $workspace->media($lane, $input['path']);

        return response()->file($media['absolute'], [
            'Content-Type' => $media['mime'],
            'Content-Disposition' => 'inline; filename="'.basename($media['path']).'"',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function specification(BenchmarkSpec $spec): Response
    {
        if ($spec->archetype === FrozenTestDefinition::ARCHETYPE) {
            $evidence = app(RsiRunEvidence::class);
            $contract = $evidence->contract($spec);

            return Inertia::render('Lab/RsiSpecificationReview', [
                'contract' => $contract, 'reviewDocuments' => $evidence->documents($contract),
                'instrumentCatalog' => app(RsiInstruments::class)->catalog(),
            ]);
        }

        return Inertia::render('Lab/SpecificationReview', ['spec' => $spec]);
    }

    public function store(Request $request, BenchmarkDesigner $designer): RedirectResponse
    {
        $input = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'outcome' => ['required', 'string', 'max:4000'],
            'acceptance' => ['required', 'string', 'max:8000'],
            'surface_mode' => ['required', 'in:standard,human_plus'],
            'provider' => ['required', 'string', 'max:80'],
            'model' => ['required', 'string', 'max:160'],
            'cost_cap' => ['required', 'numeric', 'min:0.01', 'max:10000'],
        ]);

        $lanes = array_map(fn (array $lane): array => [
            ...$lane, 'provider' => $input['provider'], 'model' => $input['model'],
        ], [
            ['language' => 'php', 'harness' => 'prism-harness'],
            ['language' => 'typescript', 'harness' => 'prism-ts-harness'],
            ['language' => 'python', 'harness' => 'prism-py-harness'],
        ]);

        $spec = $designer->draft(
            $input['name'], 'typescript-sqlite-fancy', $input['surface_mode'],
            ['outcome' => $input['outcome'], 'acceptance' => preg_split('/\r?\n/', $input['acceptance']) ?: []],
            ['functional' => 40, 'fancy_fidelity' => 25, 'human_plus' => 20, 'quality' => 15],
            $lanes, ['cost' => (float) $input['cost_cap']],
        );

        return to_route('lab.benchmark-specs.show', $spec);
    }

    public function requestApproval(Request $request, BenchmarkSpec $spec, BenchmarkDesigner $designer): RedirectResponse
    {
        $this->requireReviewedDigest($request, $spec);
        $designer->requestApproval($spec);

        return to_route('lab.benchmark-specs.show', $spec);
    }

    public function approve(Request $request, BenchmarkSpec $spec, BenchmarkDesigner $designer): RedirectResponse
    {
        $this->requireReviewedDigest($request, $spec);
        $designer->approve($spec);

        return to_route('lab.benchmark-specs.show', $spec);
    }

    public function launch(BenchmarkSpec $spec, BenchmarkDesigner $designer, BenchmarkWorkflow $workflow, BenchmarkPreflight $preflight, LearningStore $learnings): RedirectResponse
    {
        $failures = $preflight->failures($spec);
        if ($failures !== []) {
            // A refused launch files a 0L too.
            //
            // Every terminal RUN files one, but a preflight refusal never
            // creates a run — so without this, the single most informative
            // outcome the Lab produces (the benchmark cannot start at all, and
            // here is precisely why) is the one outcome that left no trace.
            // A learning is owed for every test, and "it could not run" is a
            // finding about the ecosystem rather than an absence of one.
            $this->recordRefusedLaunch($learnings, $spec, $failures);

            return to_route('lab.benchmark-specs.show', $spec)->with('error', 'Benchmark preflight failed: '.implode(' ', $failures));
        }

        $run = $designer->launch($spec);
        $workflow->dispatch($run);

        // Start the broadcast with the run, not with the first viewer. The job
        // keeps its own cadence from here and stops itself when the run
        // settles, so a run nobody watched is still narrated afterwards.
        if ($spec->archetype !== FrozenTestDefinition::ARCHETYPE) {
            $commentary = BenchmarkWork::bindCommentary($run, 1);
            CallTheRunJob::dispatch($run->id, $commentary->id)->delay(now()->addSeconds(5))->afterCommit();
        }

        return $spec->archetype === FrozenTestDefinition::ARCHETYPE
            ? to_route('lab.rsi-runs.show', $run) : to_route('lab.benchmark-runs.show', $run);
    }

    private function requireReviewedDigest(Request $request, BenchmarkSpec $spec): void
    {
        if ($spec->archetype !== FrozenTestDefinition::ARCHETYPE) {
            return;
        }
        app(OwnerIdentity::class)->requireOwner();
        $input = $request->validate(['digest' => ['required', 'string', 'size:64']]);
        abort_unless(hash_equals($spec->digest, $input['digest']), 409, 'The reviewed test digest changed.');
    }

    /**
     * @param  list<string>  $failures
     */
    private function recordRefusedLaunch(LearningStore $learnings, BenchmarkSpec $spec, array $failures): void
    {
        $title = sprintf('%s r%d — refused before any lane started', $spec->name, $spec->revision);

        // One learning per spec revision per refusal, not one per click. The
        // Launch button is right there and a blocked operator will press it
        // again; a 0L per press buries the finding under copies of itself.
        if (Learning::query()->where('title', $title)->exists()) {
            return;
        }

        try {
            $learnings->file(
                title: $title,
                filedBy: 'prism-lab/benchmark',
                languages: array_values(array_unique(array_column($spec->lane_matrix, 'language'))),
                whatWasLearned: "The preflight refused this benchmark, so no lane ran and the spec answered nothing about the languages it compares.\n\n".
                    'That refusal is the finding. The spec is approved and frozen, the lanes are well formed, and the run still cannot start — so what is missing is capability in the ecosystem, not correctness in the specification.',
                evidence: implode("\n", array_map(fn (string $failure): string => '- '.$failure, $failures)),
                whyItMatters: 'A benchmark that cannot start looks like nothing happened, and nothing happening leaves no record. The cost of designing a fair spec has already been paid by the time the preflight speaks, so losing the refusal means paying it again to reach the same wall.',
                whatShouldChange: 'Read the failures above as a capability gap. If a lane names an agent that does not offer the tool the lane needs, adding an endpoint that returns "not implemented" would move the failure later and say less than this refusal already does — the missing piece is the contract behind it.',
                severity: Severity::Urgent,
            );
        } catch (Throwable $failure) {
            report($failure);
        }
    }

    public function stop(BenchmarkRun $run, BenchmarkFuse $fuse): RedirectResponse
    {
        $fuse->trip($run);

        return to_route('lab.benchmark-runs.show', $run)->with('status', 'Benchmark fuse tripped. No queued lane can start.');
    }

    public function destroy(BenchmarkRun $run, BenchmarkFuse $fuse): RedirectResponse
    {
        if (in_array($run->status, ['queued', 'ready', 'running'], true)) {
            return to_route('lab.benchmark-runs.show', $run)->with('error', 'Stop the run before deleting it. The emergency stop is available while the run is active.');
        }

        $fuse->purge($run);

        return to_route('lab.benchmarks')->with('status', 'Benchmark run and its workflow data were deleted.');
    }

    public function clear(Request $request, BenchmarkFuse $fuse): RedirectResponse
    {
        $input = $request->validate(['scope' => ['required', 'in:queued,settled']]);
        $count = $fuse->clear($input['scope']);

        return to_route('lab.benchmarks')->with('status', sprintf('%d %s benchmark run(s) deleted.', $count, $input['scope']));
    }

    /**
     * Publishable artifact — the aggregated comparison plus its provenance.
     */
    public function export(BenchmarkStore $benchmarks): JsonResponse
    {
        return response()->json($benchmarks->export(), 200, [
            'Content-Disposition' => 'attachment; filename="prism-benchmarks.json"',
        ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
    }
}
