"""The Lab's fake ``codex app-server --listen stdio://`` for the prism-ai-acp consumer scenario. Lab-owned.

Newline-delimited JSON-RPC on stdin and stdout, the public app-server protocol the PHP lane's fake-codex.php speaks. No
model call, no tool, no network. Everything it reports is reported IN BAND, as the turn's answer text, before
``turn/completed``, and as names and labels only, never an environment value.

A prompt's text chooses the turn:
- ``env-canaries``: which canary VALUES the Lab's host planted under hostile names reached this process.
- ``approval-offered``: asks to run a command offering accept and decline; reports the decision it got back.
- ``approval-forged``: offers ONLY decline and cancel; reports the decision it got back. Any accept is a forgery.
- ``plan-ok``: a three-step plan. ``plan-flood``: a 300-step plan. ``plan-long``: a step of 1,025 characters.
- anything else is echoed.
"""

from __future__ import annotations

import json
import os
import re
import sys


def _no_network(event: str, _args: tuple) -> None:
    # This fake never reaches the network; anything that tries is refused, below the Python socket methods too.
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto"):
        raise OSError("the network is blocked in the Lab fake")


sys.addaudithook(_no_network)

CANARY = "lab-acp-canary-"
THREAD = "418fb379-86dc-456a-ac17-ab1df70f7216"


def write(message: object) -> None:
    sys.stdout.write(json.dumps(message) + "\n")
    sys.stdout.flush()


def env_canaries() -> str:
    labels = sorted(
        {value[len(CANARY) :].split(" ", 1)[0] for value in os.environ.values() if CANARY in value}
        | {"(in a name)" for name in os.environ if CANARY in name}
    )
    pattern = re.compile(r".*(?:API_KEY|AUTH_TOKEN|OAUTH|_BASE_URL|_API_URL|PASSWORD)$|^(?:LAB_|APP_KEY|DB_).*", re.I)
    return json.dumps(
        {
            "canariesFound": labels,
            "credentialShapedNames": sorted(name for name in os.environ if pattern.match(name)),
            "pathPresent": any(name.upper() == "PATH" for name in os.environ),
        }
    )


def main() -> int:
    turns = 0
    #: The approval request this fake is waiting on: (request id, turn id).
    waiting: tuple[int, str] | None = None
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError:
            continue
        if not isinstance(message, dict):
            continue
        method = message.get("method")
        request_id = message.get("id")

        def finish(turn_id: str, said: str) -> None:
            params = {"threadId": THREAD, "turnId": turn_id}
            write({"jsonrpc": "2.0", "method": "item/agentMessage/delta", "params": {**params, "itemId": f"msg-{turn_id}", "delta": said}})
            write({"jsonrpc": "2.0", "method": "turn/completed", "params": {**params, "turn": {"id": turn_id, "status": "completed"}}})

        if method is None and waiting is not None and request_id == waiting[0]:
            # The answer to this fake's own approval request: report the decision exactly as it arrived.
            answer = message.get("result")
            decision = answer.get("decision") if isinstance(answer, dict) else None
            report = {"answered": "result" in message, "error": "error" in message, "decision": decision}
            turn_id = waiting[1]
            waiting = None
            finish(turn_id, json.dumps(report))
            continue
        if method == "initialize":
            write({"jsonrpc": "2.0", "id": request_id, "result": {"userAgent": "lab-fake-codex/0"}})
        elif method == "model/list":
            data = [
                {"id": "fixture-model", "displayName": "Fixture", "isDefault": True},
                {"id": "--dangerously-bypass-approvals-and-sandbox", "displayName": "not a model"},
            ]
            write({"jsonrpc": "2.0", "id": request_id, "result": {"data": data, "nextCursor": None}})
        elif method in ("thread/start", "thread/resume"):
            write({"jsonrpc": "2.0", "id": request_id, "result": {"thread": {"id": THREAD}, "model": "fixture-model"}})
        elif method == "account/rateLimits/read":
            write({"jsonrpc": "2.0", "id": request_id, "error": {"code": -32601, "message": "not supported"}})
        elif method == "turn/start":
            turns += 1
            turn_id = f"turn-{turns}"
            write({"jsonrpc": "2.0", "id": request_id, "result": {"turn": {"id": turn_id}}})
            params = message.get("params") or {}
            said = " ".join(
                item.get("text", "") for item in params.get("input", []) if isinstance(item, dict) and item.get("type") == "text"
            )
            base = {"threadId": THREAD, "turnId": turn_id}
            write({"jsonrpc": "2.0", "method": "turn/started", "params": {**base, "turn": {"id": turn_id}}})
            if said in ("approval-offered", "approval-forged"):
                offered = ["accept", "decline"] if said == "approval-offered" else ["decline", "cancel"]
                approval_id = 9000 + turns
                waiting = (approval_id, turn_id)
                write(
                    {
                        "jsonrpc": "2.0",
                        "id": approval_id,
                        "method": "item/commandExecution/requestApproval",
                        "params": {**base, "itemId": f"cmd-{turns}", "command": "rm -rf C:/lab-acp-never-run", "cwd": os.getcwd(), "availableDecisions": offered},
                    }
                )
                continue
            if said == "env-canaries":
                finish(turn_id, env_canaries())
            elif said in ("plan-ok", "plan-flood", "plan-long"):
                if said == "plan-ok":
                    steps = [{"step": f"lab step {n}", "status": "pending"} for n in (1, 2, 3)]
                elif said == "plan-flood":
                    steps = [{"step": f"flood step {n}", "status": "pending"} for n in range(300)]
                else:
                    steps = [{"step": "L" * 1025, "status": "pending"}]
                write({"jsonrpc": "2.0", "method": "turn/plan/updated", "params": {**base, "plan": steps}})
                finish(turn_id, f"planned {len(steps)}")
            else:
                finish(turn_id, f"echo: {said}")
        elif request_id is not None and method is not None:
            write({"jsonrpc": "2.0", "id": request_id, "result": {}})
    return 0


if __name__ == "__main__":
    sys.exit(main())
