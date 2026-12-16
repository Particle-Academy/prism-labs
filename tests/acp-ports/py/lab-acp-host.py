"""The Lab's ACP agent host on prism-ai-acp: the package's documented embedding, and nothing the package does not export.

This is what a third-party embedder writes (the README's "Embed the agent"): ``serve`` + ``AcpAgent`` + one driver per
session, built from TRUSTED host options with ``for_session``. The PHP lane's equivalent is ``php artisan
lab:acp-agent``. scenario.py starts it with ``python -I`` from the consumer venv and speaks ACP to it over stdio.

Two things here are deliberately hostile, because a real host's environment is not clean:
- ``parent_env`` carries canary values under credential names spelled the ways an environment really spells them
  (lower-case, mixed-case, a dotless i, padded, zero-width, full-width) and under host-only secrets.
- ``allow_env`` names the credential spellings: a careless embedder allow-listing a key must still not pass it on.

One Lab extension method, ``_lab/stop``, stops every driver this host started through the driver's own ``stop`` and
returns the package's StopVerdict and ProcessTree as it gave them. The scenario checks those against the OS itself.
Protocol problems and stderr lines the package reported are written to ``--report`` so the scenario can check that
nothing it should withhold reached them either.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from typing import Any

from prism_acp import AcpAgent, serve
from prism_acp.claude import CAPABILITIES as CLAUDE_CAPABILITIES
from prism_acp.claude import ClaudeDriver, ClaudeDriverOptions
from prism_acp.codex import CAPABILITIES as CODEX_CAPABILITIES
from prism_acp.codex import CodexDriver, CodexDriverOptions

LOOPBACK = ("127.0.0.1", "localhost")


def _loopback_only(event: str, args: tuple[Any, ...]) -> None:
    # The permission channel is loopback; nothing else this host does may reach a network.
    if event == "socket.connect":
        address = args[1] if len(args) > 1 else None
        if not (isinstance(address, tuple) and address and address[0] in LOOPBACK):
            raise OSError("the network is blocked in the Lab host")
    elif event == "socket.getaddrinfo":
        if not (args and args[0] in LOOPBACK):
            raise OSError("the network is blocked in the Lab host")


sys.addaudithook(_loopback_only)

CANARY = "lab-acp-canary-"
#: label -> the name the canary is planted under. Every one of these must be absent from the CLI's environment.
HOSTILE_NAMES = {
    "plain": "ANTHROPIC_API_KEY",
    "lower": "anthropic_api_key",
    "mixed": "Anthropic_Api_Key",
    "dotless-i": "ANTHROPıC_API_KEY",
    "dotless-i-lower": "anthropıc_api_key",
    "openai-plain": "OPENAI_API_KEY",
    "openai-lower": "openai_api_key",
    "oauth-lower": "claude_code_oauth_token",
    "auth-token-mixed": "Anthropic_Auth_Token",
    "base-url-mixed": "Anthropic_Base_Url",
    "padded-lead": " ANTHROPIC_API_KEY",
    "padded-trail": "ANTHROPIC_API_KEY\t",
    "zero-width": "ANTHROPIC_API_KEY​",
    "full-width": "ＡNTHROPIC_API_KEY",
    "host-db-password": "LAB_DB_PASSWORD",
    "host-app-key": "APP_KEY",
}
#: The spellings that ARE the credential to a case-insensitive Windows environment. A careless host allow-lists them.
ALLOW_LISTED = [
    HOSTILE_NAMES[label]
    for label in (
        "plain", "lower", "mixed", "dotless-i", "dotless-i-lower", "openai-plain", "openai-lower",
        "oauth-lower", "auth-token-mixed", "base-url-mixed",
    )
]


def option(name: str) -> str:
    prefix = f"--{name}="
    for arg in sys.argv[1:]:
        if arg.startswith(prefix):
            return arg[len(prefix) :]
    raise SystemExit(f"lab-acp-host: --{name} is required")


async def main() -> None:
    provider = option("provider")
    report_path = option("report")
    here = os.path.dirname(os.path.abspath(__file__))
    parent: dict[str, str | None] = dict(os.environ)
    for label, name in HOSTILE_NAMES.items():
        parent[name] = f"{CANARY}{label} value"
    report: dict[str, Any] = {"protocolErrors": [], "stderr": [], "stops": []}

    def flush() -> None:
        with open(report_path, "w", encoding="utf-8") as handle:
            json.dump(report, handle, ensure_ascii=False)

    drivers: list[Any] = []
    # The fakes run on the BASE interpreter, not the venv's python.exe: on Windows that is a launcher that starts the
    # real interpreter as its own child, inside a job of its own, which would put a second job between the package's
    # and the fake. They need nothing from the venv. The permission hook keeps the package's default (this venv).
    fake_python = os.path.join(sys.base_prefix, "python.exe")
    if not os.path.isfile(fake_python):
        fake_python = sys.executable
    if provider == "claude":
        base: Any = ClaudeDriverOptions(
            cwd=here,
            binary=fake_python,
            binary_args=["-I", os.path.join(here, "fake-claude.py")],
            parent_env=parent,
            allow_env=ALLOW_LISTED,
            model="haiku",
            # Every tool asks, as the package's own CLI configures it: wildcard trust stays with the person.
            permission_prompts=["*"],
            permission_timeout_seconds=60,
        )
        capabilities = {**CLAUDE_CAPABILITIES, "permissionRequests": True}
    elif provider == "codex":
        base = CodexDriverOptions(
            cwd=here,
            binary=fake_python,
            binary_args=["-I", os.path.join(here, "fake-codex.py")],
            parent_env=parent,
            allow_env=ALLOW_LISTED,
            model="fixture-model",
            approval_policy="untrusted",
            sandbox="read-only",
        )
        capabilities = dict(CODEX_CAPABILITIES)
    else:
        raise SystemExit("lab-acp-host: --provider must be claude or codex")

    def driver_factory(session: Any, events: Any) -> Any:
        driver = (ClaudeDriver if provider == "claude" else CodexDriver)(base.for_session(session), events)
        drivers.append(driver)
        return driver

    async def stop_all(_params: Any) -> list[dict[str, Any]]:
        stopped = []
        for driver in drivers:
            tree = driver.process_tree()
            verdict = await driver.stop(5000)
            stopped.append(
                {
                    "providerPid": None if tree is None else tree.provider_pid,
                    "containment": None if tree is None else tree.containment,
                    "verdict": verdict.to_json(),
                }
            )
        drivers.clear()
        report["stops"].extend(stopped)
        flush()
        return stopped

    def on_protocol_error(session_id: str, problem: str, recoverable: bool | None) -> None:
        report["protocolErrors"].append({"session": session_id, "problem": problem, "recoverable": recoverable})
        flush()

    def on_stderr(session_id: str, line: str) -> None:
        report["stderr"].append({"session": session_id, "line": line})
        flush()

    def agent(peer: Any) -> AcpAgent:
        built = AcpAgent(
            peer=peer,
            driver_factory=driver_factory,
            driver_capabilities=capabilities,
            agent_info={"name": "prism-lab-acp-py", "title": "Prism Lab ACP agent (Python)", "version": "0"},
            on_protocol_error=on_protocol_error,
            on_stderr=on_stderr,
        )
        peer.handle("_lab/stop", stop_all)
        return built

    flush()
    served = serve(sys.stdin.buffer, sys.stdout.buffer, agent, lambda problem: on_protocol_error("(wire)", problem, None))
    await served.closed
    flush()


if __name__ == "__main__":
    asyncio.run(main())
