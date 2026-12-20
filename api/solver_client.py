"""Solver invocation boundary enforcing direct multi-wave solver.handler execution."""
import json

import httpx

from api.config import Settings
from shared.models import Assignment, Snapshot


class SolverClient:
    def __init__(self, settings: Settings):
        self.settings = settings

    def solve_smoke(self, snapshot: Snapshot) -> dict:
        payload = snapshot.model_dump(mode="json")
        if self.settings.solver_mode == "in-process":
            from solver.smoke import handler

            return handler(payload)
        return self.solve_proposal(snapshot, previous_assignments=[])

    def solve_proposal(
        self,
        snapshot: Snapshot,
        *,
        previous_assignments: list[Assignment] | None = None,
    ) -> dict:
        request_payload = {
            "snapshot": snapshot.model_dump(mode="json"),
            "previousAssignments": [a.model_dump(mode="json") for a in (previous_assignments or [])],
            "timeLimitSeconds": self.settings.solver_time_limit_seconds,
            "randomSeed": self.settings.solver_random_seed,
            "numWorkers": self.settings.solver_num_workers,
        }

        if self.settings.solver_mode == "in-process":
            from solver.handler import handler as full_handler

            return full_handler(request_payload)

        if self.settings.solver_mode == "local-http":
            base = self.settings.solver_url.rstrip("/")
            target = base if base.endswith("/invocations") else f"{base}/2015-03-31/functions/function/invocations"
            resp = httpx.post(
                target,
                json=request_payload,
                timeout=max(5.0, self.settings.solver_time_limit_seconds + 2.0),
            )
            resp.raise_for_status()
            return resp.json()

        if self.settings.solver_mode == "aws-lambda":
            import boto3

            client = boto3.client("lambda", region_name=self.settings.aws_region)
            res = client.invoke(
                FunctionName=self.settings.solver_lambda_name,
                InvocationType="RequestResponse",
                Payload=json.dumps(request_payload).encode("utf-8"),
            )
            return json.loads(res["Payload"].read().decode("utf-8"))

        raise ValueError(f"Unsupported SOLVER_MODE: {self.settings.solver_mode}")
