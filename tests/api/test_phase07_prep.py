"""Phase 07A Production Preparation Regression Suite (SYNC-20)."""
from datetime import UTC, datetime, timedelta
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
from types import SimpleNamespace
import yaml

from api.auth import require_staff
from api.seed import seed_demo_wedding
from shared.repository import LocalDynamoRepository, wedding_pk
from tests.api.test_foundation import _test_settings


def test_seed_preserves_staff_membership_across_seed_recovery_and_reset(tmp_path):
    cfg = _test_settings(
        tmp_path,
        app_env="staging",
        auth_mode="cognito",
        cognito_user_pool_id="ap-south-1_pool",
        cognito_client_id="client123",
    )
    repo = LocalDynamoRepository(cfg.local_adapter_sqlite_path)
    staff_row = {"PK": wedding_pk("demo"), "SK": "STAFF#test-sub", "role": "Host", "active": True}
    repo.batch_put([staff_row])

    # 1. First seed preserves STAFF#test-sub
    res1 = seed_demo_wedding(repo, "demo", reset=False)
    assert res1["seeded"] is True and res1["itemCount"] == 46
    assert repo.get(wedding_pk("demo"), "STAFF#test-sub") is not None

    # 2. Interrupted seed recovery preserves STAFF#test-sub
    meta = repo.get(wedding_pk("demo"), "META")
    assert meta is not None
    repo.batch_put([{**meta, "seedComplete": False}])
    res_rec = seed_demo_wedding(repo, "demo", reset=False)
    assert res_rec["seeded"] is True and res_rec["itemCount"] == 46
    assert repo.get(wedding_pk("demo"), "STAFF#test-sub") is not None

    # 3. Reset preserves STAFF#test-sub and require_staff succeeds in Cognito mode
    res_reset = seed_demo_wedding(repo, "demo", reset=True)
    assert res_reset["seeded"] is True and res_reset["itemCount"] == 46
    assert repo.get(wedding_pk("demo"), "STAFF#test-sub") is not None

    req = SimpleNamespace(
        scope={
            "aws.event": {
                "requestContext": {
                    "authorizer": {
                        "jwt": {
                            "claims": {
                                "token_use": "access",
                                "sub": "test-sub",
                                "iss": "https://cognito-idp.ap-south-1.amazonaws.com/ap-south-1_pool",
                                "client_id": "client123",
                                "exp": (datetime.now(UTC) + timedelta(hours=1)).timestamp(),
                                "cognito:groups": ["Host"],
                            }
                        }
                    }
                }
            }
        }
    )
    actor = require_staff("demo", req, authorization="Bearer dummy", settings=cfg)
    assert actor.actor_id == "test-sub" and actor.role == "Host"


def test_bootstrap_staff_module_help_and_no_cli_password():
    proc = subprocess.run(
        [sys.executable, "-m", "infra.scripts.bootstrap_staff", "--help"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    assert "--temp-password" not in proc.stdout
    assert "--prompt-temp-password" in proc.stdout


def test_sam_template_alarms_cognito_domain_and_no_dummy_solver_image():
    raw = Path("infra/template.yaml").read_text(encoding="utf-8")
    assert "000000000000" not in raw

    class _SamLoader(yaml.SafeLoader):
        pass

    for tag in ("!Ref", "!Sub", "!GetAtt", "!If", "!Equals", "!Not", "!Select", "!Split"):
        _SamLoader.add_constructor(tag, lambda loader, node, t=tag: f"{t}:{node.value}")

    sam = yaml.load(raw, Loader=_SamLoader)
    res = sam["Resources"]
    assert "StaffUserPoolDomain" in res
    assert "CognitoHostedDomainUrl" in sam["Outputs"]
    assert "Metadata" not in res["SolverFunction"]
    assert res["SolverFunction"]["Properties"]["PackageType"] == "Image"
    assert res["SolverFunction"]["Properties"]["ImageUri"] == "!Ref:SolverImageUri"
    assert "sha256:" in sam["Parameters"]["SolverImageUri"]["AllowedPattern"]
    assert res["HttpApi5xxAlarm"]["Properties"]["Namespace"] == "AWS/ApiGateway"
    assert res["HttpApi5xxAlarm"]["Properties"]["MetricName"] == "5xx"
    assert res["ApiLambdaErrorsAlarm"]["Properties"]["Namespace"] == "AWS/Lambda"
    assert ">= 2500ms" in res["SolverDurationAlarm"]["Properties"]["AlarmDescription"]


def _write_cli_stub(bin_dir: Path, name: str, py_body: str) -> Path:
    py_script = bin_dir / f"_{name}_stub.py"
    py_script.write_text(py_body, encoding="utf-8")
    if sys.platform == "win32":
        wrapper = bin_dir / f"{name}.cmd"
        wrapper.write_text(f'@echo off\r\n"{sys.executable}" "{py_script}" %*\r\n', encoding="utf-8")
    else:
        wrapper = bin_dir / name
        wrapper.write_text(f'#!/usr/bin/env sh\nexec "{sys.executable}" "{py_script}" "$@"\n', encoding="utf-8")
        wrapper.chmod(wrapper.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return wrapper


def test_deploy_script_exact_changeset_immutable_artifacts_and_portable_ci(tmp_path):
    shell_exe = shutil.which("pwsh") or shutil.which("powershell")
    assert shell_exe is not None, "pwsh or powershell must be available on PATH"

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    trace_file = tmp_path / "trace.jsonl"

    aws_stub = """import json, os, sys
from pathlib import Path
args = sys.argv[1:]
with Path(os.environ["TRACE_FILE"]).open("a", encoding="utf-8") as fh:
    fh.write(json.dumps({"tool": "aws", "args": args}) + "\\n")
svc = args[0] if args else ""
sub = args[1] if len(args) > 1 else ""
if svc == "sts" and sub == "get-caller-identity":
    print(json.dumps({"Account": os.environ.get("MOCK_ACCOUNT_ID", "123456789012")}))
    sys.exit(0)
if svc == "ecr" and sub == "describe-images":
    digest = os.environ.get("MOCK_ECR_DIGEST", "sha256:" + "a" * 64)
    print(json.dumps({"imageDetails": [{"imageDigest": digest}]}))
    sys.exit(0)
if svc == "cloudformation" and sub == "describe-change-set":
    cs_arn = os.environ.get("MOCK_CHANGESET_ARN", "arn:aws:cloudformation:ap-south-1:123456789012:changeSet/samcli-1/uuid")
    desc_id = os.environ.get("MOCK_DESC_CS_ID", cs_arn)
    stack_name = os.environ.get("MOCK_DESC_STACK_NAME", "baraatmode-demo")
    status = os.environ.get("MOCK_CS_STATUS", "CREATE_COMPLETE")
    exec_status = os.environ.get("MOCK_CS_EXEC_STATUS", "AVAILABLE")
    solver_param = os.environ.get("MOCK_PARAM_SOLVER_URI", f"123456789012.dkr.ecr.ap-south-1.amazonaws.com/baraat-solver@sha256:{'a' * 64}")
    payload = {
        "ChangeSetId": desc_id,
        "Status": status,
        "ExecutionStatus": exec_status,
    }
    if stack_name:
        payload["StackName"] = stack_name
    if os.environ.get("MOCK_OMIT_PARAMS") != "1":
        payload["Parameters"] = [{"ParameterKey": "SolverImageUri", "ParameterValue": solver_param}]
    print(json.dumps(payload))
    sys.exit(0)
if svc == "cloudformation" and sub == "get-template":
    tpl_mode = os.environ.get("MOCK_TEMPLATE_MODE", "repo_yaml")
    stage = args[args.index("--template-stage") + 1] if "--template-stage" in args and args.index("--template-stage") + 1 < len(args) else "Processed"
    if tpl_mode == "repo_yaml":
        if stage == "Original":
            print(json.dumps({"TemplateBody": Path("infra/template.yaml").read_text(encoding="utf-8")}))
        else:
            print(json.dumps({"TemplateBody": {"Resources": {"SolverFunction": {"Type": "AWS::Lambda::Function", "Properties": {"PackageType": "Image", "Code": {"ImageUri": {"Ref": "SolverImageUri"}}}}}}}))
    elif tpl_mode == "bad_metadata":
        print(json.dumps({"TemplateBody": {"Resources": {"SolverFunction": {"Metadata": {"Dockerfile": "solver/Dockerfile"}, "Properties": {"PackageType": "Image", "ImageUri": {"Ref": "SolverImageUri"}}}}}}))
    elif tpl_mode == "wrong_literal_digest":
        wrong_uri = f"123456789012.dkr.ecr.ap-south-1.amazonaws.com/baraat-solver@sha256:{'b' * 64}"
        print(json.dumps({"TemplateBody": {"Resources": {"SolverFunction": {"Properties": {"PackageType": "Image", "ImageUri": wrong_uri}}}}}))
    elif tpl_mode == "unresolved_ref":
        print(json.dumps({"TemplateBody": {"Resources": {"SolverFunction": {"Properties": {"PackageType": "Image", "ImageUri": {"Ref": "OtherParam"}}}}}}))
    elif tpl_mode == "missing_image":
        print(json.dumps({"TemplateBody": {"Resources": {"SolverFunction": {"Properties": {"PackageType": "Image"}}}}}))
    sys.exit(0)
if svc == "cloudformation" and sub == "describe-stacks":
    stack_status = os.environ.get("MOCK_STACK_STATUS", "UPDATE_COMPLETE")
    print(json.dumps({"Stacks": [{"StackName": "baraatmode-demo", "StackStatus": stack_status}]}))
    sys.exit(0)
if svc == "cloudformation" and sub == "wait":
    if os.environ.get("MOCK_WAIT_FAIL") == "1":
        sys.exit(255)
    sys.exit(0)
if svc == "cloudformation" and sub == "execute-change-set":
    sys.exit(0)
sys.exit(0)
"""
    sam_stub = """import json, os, sys
from pathlib import Path
args = sys.argv[1:]
with Path(os.environ["TRACE_FILE"]).open("a", encoding="utf-8") as fh:
    fh.write(json.dumps({"tool": "sam", "args": args}) + "\\n")
if args and args[0] == "deploy":
    if os.environ.get("MOCK_DEPLOY_STDERR") == "1":
        sys.stderr.write("SAM preview notice on stderr\\n")
        sys.stderr.flush()
    if os.environ.get("MOCK_DEPLOY_FAIL") == "1":
        sys.stderr.write("SAM preview failure diagnostic\\n")
        sys.stderr.flush()
        sys.exit(17)
    mode = os.environ.get("MOCK_DEPLOY_ARN_MODE", "single")
    if mode == "single":
        cs_arn = os.environ.get("MOCK_CHANGESET_ARN", "arn:aws:cloudformation:ap-south-1:123456789012:changeSet/samcli-1/uuid")
        print(f"CloudFormation events from stack operations\\nChangeSet ARN: {cs_arn}")
    elif mode == "ambiguous":
        print("ChangeSet ARN: arn:aws:cloudformation:ap-south-1:123456789012:changeSet/samcli-1/uuid")
        print("ChangeSet ARN: arn:aws:cloudformation:ap-south-1:123456789012:changeSet/parallel/uuid")
    elif mode == "none":
        print("No change set ARN emitted")
sys.exit(0)
"""
    aws_wrapper = _write_cli_stub(bin_dir, "aws", aws_stub)
    sam_wrapper = _write_cli_stub(bin_dir, "sam", sam_stub)

    plan_file = tmp_path / "plan.json"
    tpl_file = tmp_path / "template.yaml"
    tpl_file.write_text(Path("infra/template.yaml").read_text(encoding="utf-8"), encoding="utf-8")
    dockerfile = tmp_path / "Dockerfile"
    dockerfile.write_text(Path("solver/Dockerfile").read_text(encoding="utf-8"), encoding="utf-8")

    env = {
        **os.environ,
        "PATH": f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}",
        "TRACE_FILE": str(trace_file),
    }
    resolved_aws = shutil.which("aws", path=env["PATH"])
    resolved_sam = shutil.which("sam", path=env["PATH"])
    assert resolved_aws is not None and Path(resolved_aws).resolve() == aws_wrapper.resolve()
    assert resolved_sam is not None and Path(resolved_sam).resolve() == sam_wrapper.resolve()

    digest_uri = f"123456789012.dkr.ecr.ap-south-1.amazonaws.com/baraat-solver@sha256:{'a' * 64}"
    base_args = [
        shell_exe,
        "-NoProfile",
        "-File",
        "infra/scripts/deploy.ps1",
        "-AllowedSpaOrigin",
        "https://demo.amplifyapp.com",
        "-CognitoDomainPrefix",
        "baraat-demo",
        "-SolverImageUri",
        digest_uri,
        "-TemplateFile",
        str(tpl_file),
        "-SolverDockerfile",
        str(dockerfile),
        "-PlanFile",
        str(plan_file),
    ]
    if sys.platform == "win32":
        base_args[2:2] = ["-ExecutionPolicy", "Bypass"]

    # 1. Mutable tag URI is rejected (exit 2)
    tag_args = [*base_args]
    tag_args[tag_args.index(digest_uri)] = "123456789012.dkr.ecr.ap-south-1.amazonaws.com/baraat-solver:v1"
    tag_proc = subprocess.run(tag_args, env=env, capture_output=True, text=True)
    assert tag_proc.returncode == 2

    # 2. Failing sam deploy with stderr diagnostic propagates exit 17, preserves output, and leaves no plan
    fail_proc = subprocess.run(base_args, env={**env, "MOCK_DEPLOY_FAIL": "1"}, capture_output=True, text=True)
    assert fail_proc.returncode == 17
    assert "SAM preview failure diagnostic" in fail_proc.stdout
    assert "complete" not in fail_proc.stdout.lower()
    assert not plan_file.exists()

    # 3. Failed/non-available change set, ambiguous ARN, missing StackName/Parameters, or invalid packaged template fails closed
    for extra_env in (
        {"MOCK_CS_STATUS": "FAILED", "MOCK_CS_EXEC_STATUS": "UNAVAILABLE"},
        {"MOCK_DEPLOY_ARN_MODE": "ambiguous"},
        {"MOCK_DESC_STACK_NAME": ""},
        {"MOCK_OMIT_PARAMS": "1"},
        {"MOCK_PARAM_SOLVER_URI": f"123456789012.dkr.ecr.ap-south-1.amazonaws.com/baraat-solver@sha256:{'b' * 64}"},
        {"MOCK_TEMPLATE_MODE": "bad_metadata"},
        {"MOCK_TEMPLATE_MODE": "wrong_literal_digest"},
        {"MOCK_TEMPLATE_MODE": "unresolved_ref"},
        {"MOCK_TEMPLATE_MODE": "missing_image"},
    ):
        neg_proc = subprocess.run(base_args, env={**env, **extra_env}, capture_output=True, text=True)
        assert neg_proc.returncode == 6, f"Expected exit 6 for {extra_env}, got {neg_proc.returncode}: {neg_proc.stderr}"
        assert not plan_file.exists()

    # Empty -StackName is rejected upfront
    empty_stack_proc = subprocess.run([*base_args, "-StackName", ""], env=env, capture_output=True, text=True)
    assert empty_stack_proc.returncode != 0
    assert not plan_file.exists()

    # 4. Positive fixture: actual repository infra/template.yaml (YAML with Description mentioning solver/Dockerfile) passes with stderr notice & exact --image-repositories mapping
    trace_file.unlink(missing_ok=True)
    prev_proc = subprocess.run(base_args, env={**env, "MOCK_DEPLOY_STDERR": "1"}, capture_output=True, text=True)
    assert prev_proc.returncode == 0, prev_proc.stderr
    assert "SAM preview notice on stderr" in prev_proc.stdout
    assert plan_file.exists()
    plan_data = json.loads(plan_file.read_text(encoding="utf-8-sig"))
    expected_cs_arn = "arn:aws:cloudformation:ap-south-1:123456789012:changeSet/samcli-1/uuid"
    assert plan_data["changeSetArn"] == expected_cs_arn
    assert plan_data["accountId"] == "123456789012"
    assert plan_data["solverImageDigest"] == f"sha256:{'a' * 64}"
    assert plan_data["packagedTemplateSha256"]
    prev_trace = [json.loads(line) for line in trace_file.read_text(encoding="utf-8").splitlines() if line.strip()]
    sam_deploy_calls = [e["args"] for e in prev_trace if e["tool"] == "sam" and e["args"][:1] == ["deploy"]]
    assert len(sam_deploy_calls) == 1
    assert "--no-execute-changeset" in sam_deploy_calls[0]
    assert "--image-repositories" in sam_deploy_calls[0]
    repo_arg = sam_deploy_calls[0][sam_deploy_calls[0].index("--image-repositories") + 1]
    assert repo_arg == "SolverFunction=123456789012.dkr.ecr.ap-south-1.amazonaws.com/baraat-solver"
    get_tpl_calls = [e["args"] for e in prev_trace if e["tool"] == "aws" and e["args"][:2] == ["cloudformation", "get-template"]]
    assert len(get_tpl_calls) == 1 and "--template-stage" in get_tpl_calls[0]
    assert get_tpl_calls[0][get_tpl_calls[0].index("--template-stage") + 1] == "Original"

    # 5. Template edit after preview fails closed (exit 4) before execute-change-set
    trace_file.unlink(missing_ok=True)
    tpl_file.write_text(tpl_file.read_text(encoding="utf-8") + "\n# modified\n", encoding="utf-8")
    tamper_proc = subprocess.run([*base_args, "-Execute"], env=env, capture_output=True, text=True)
    assert tamper_proc.returncode == 4
    assert not trace_file.exists() or "execute-change-set" not in trace_file.read_text(encoding="utf-8")
    tpl_file.write_text(Path("infra/template.yaml").read_text(encoding="utf-8"), encoding="utf-8")

    # 6. Stale change-set, unrelated ARN, missing StackName/Parameters, or account mismatch fails closed without execute-change-set
    for extra_env in (
        {"MOCK_CS_EXEC_STATUS": "OBSOLETE"},
        {"MOCK_DESC_CS_ID": "arn:aws:cloudformation:ap-south-1:123456789012:changeSet/parallel/uuid"},
        {"MOCK_DESC_STACK_NAME": ""},
        {"MOCK_OMIT_PARAMS": "1"},
        {"MOCK_PARAM_SOLVER_URI": f"123456789012.dkr.ecr.ap-south-1.amazonaws.com/baraat-solver@sha256:{'b' * 64}"},
    ):
        trace_file.unlink(missing_ok=True)
        bad_exec_proc = subprocess.run([*base_args, "-Execute"], env={**env, **extra_env}, capture_output=True, text=True)
        assert bad_exec_proc.returncode == 6, f"Expected exit 6 for {extra_env}, got {bad_exec_proc.returncode}"
        assert not trace_file.exists() or "execute-change-set" not in trace_file.read_text(encoding="utf-8")
    acct_proc = subprocess.run(
        [*base_args, "-Execute"],
        env={**env, "MOCK_ACCOUNT_ID": "999999999999"},
        capture_output=True,
        text=True,
    )
    assert acct_proc.returncode == 5

    # 7. Mismatched -Execute parameter fails closed (exit 3)
    mismatch_args = [*base_args]
    mismatch_args[mismatch_args.index("https://demo.amplifyapp.com")] = "https://other.amplifyapp.com"
    mismatch_proc = subprocess.run([*mismatch_args, "-Execute"], env=env, capture_output=True, text=True)
    assert mismatch_proc.returncode == 3

    # 8. Failed wait or rollback status never reports completion
    wait_fail_proc = subprocess.run(
        [*base_args, "-Execute"],
        env={**env, "MOCK_WAIT_FAIL": "1"},
        capture_output=True,
        text=True,
    )
    assert wait_fail_proc.returncode == 255
    assert "confirmed complete" not in wait_fail_proc.stdout.lower()

    rollback_proc = subprocess.run(
        [*base_args, "-Execute"],
        env={**env, "MOCK_STACK_STATUS": "UPDATE_ROLLBACK_COMPLETE"},
        capture_output=True,
        text=True,
    )
    assert rollback_proc.returncode == 6
    assert "confirmed complete" not in rollback_proc.stdout.lower()

    # 9. Matching -Execute runs ONLY identity, describe-change-set, describe-stacks, execute-change-set, wait, describe-stacks
    trace_file.unlink(missing_ok=True)
    exec_proc = subprocess.run([*base_args, "-Execute"], env=env, capture_output=True, text=True)
    assert exec_proc.returncode == 0, exec_proc.stderr
    assert "deployment confirmed complete" in exec_proc.stdout.lower()
    trace_lines = [json.loads(line) for line in trace_file.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert [entry["tool"] for entry in trace_lines] == ["aws", "aws", "aws", "aws", "aws", "aws"]
    assert trace_lines[0]["args"][:2] == ["sts", "get-caller-identity"]
    assert trace_lines[1]["args"][:2] == ["cloudformation", "describe-change-set"]
    assert expected_cs_arn in trace_lines[1]["args"]
    assert trace_lines[2]["args"][:2] == ["cloudformation", "describe-stacks"]
    assert trace_lines[3]["args"][:2] == ["cloudformation", "execute-change-set"]
    assert expected_cs_arn in trace_lines[3]["args"]
    assert trace_lines[4]["args"][:2] == ["cloudformation", "wait"]
    assert trace_lines[5]["args"][:2] == ["cloudformation", "describe-stacks"]


def test_playwright_config_portable_without_windows_path_override():
    cfg_src = Path("e2e/playwright.config.ts").read_text(encoding="utf-8")
    assert 'process.platform === "win32"' in cfg_src
    assert "existsSync" in cfg_src
