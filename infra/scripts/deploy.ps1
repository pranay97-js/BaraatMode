<#
.SYNOPSIS
Phase 07B AWS SAM Deployment Script (Exact Reviewed Change-Set Preview & Execution).
Note: Preview (--no-execute-changeset) creates S3/CloudFormation change-set artifacts and
therefore requires explicit Owner authorization before running against an AWS account.
#>
param(
    [ValidateNotNullOrEmpty()][string]$StackName = "baraatmode-demo",
    [ValidateNotNullOrEmpty()][string]$Region = "ap-south-1",
    [ValidateNotNullOrEmpty()][string]$EnvironmentName = "demo",
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$AllowedSpaOrigin,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$CognitoDomainPrefix,
    [Parameter(Mandatory = $true)][ValidateNotNullOrEmpty()][string]$SolverImageUri,
    [ValidateNotNullOrEmpty()][string]$TemplateFile = "infra/template.yaml",
    [ValidateNotNullOrEmpty()][string]$SolverDockerfile = "solver/Dockerfile",
    [ValidateNotNullOrEmpty()][string]$PlanFile = ".local/approved-deploy-plan.json",
    [switch]$Execute
)

$ErrorActionPreference = "Stop"

function Fail-WithCode([int]$Code, [string]$Message) {
    [Console]::Error.WriteLine($Message)
    exit $Code
}

function Assert-LastExitCode([string]$StepName) {
    if ($LASTEXITCODE -ne 0) {
        $code = $LASTEXITCODE
        Fail-WithCode $code "$StepName failed with exit code $code."
    }
}

function Get-FileSha256([string]$Path) {
    if (-not (Test-Path $Path)) {
        Fail-WithCode 4 "Required deployment artifact not found: $Path"
    }
    return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-StringSha256([string]$Text) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($bytes)
        return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function ConvertFrom-TemplateBody($TemplateBody) {
    if ($null -eq $TemplateBody) {
        return $null
    }
    if ($TemplateBody -isnot [string]) {
        return $TemplateBody
    }
    $trimmed = $TemplateBody.Trim()
    if (-not $trimmed) {
        return $null
    }
    if ($trimmed.StartsWith("{")) {
        try {
            return ($trimmed | ConvertFrom-Json)
        } catch {
            Fail-WithCode 6 "Failed to parse JSON TemplateBody: $($_.Exception.Message)"
        }
    }
    $pythonExe = if (Test-Path ".venv\Scripts\python.exe") { ".venv\Scripts\python.exe" } elseif (Get-Command python3 -ErrorAction SilentlyContinue) { "python3" } else { "python" }
    $pyCode = @'
import json, sys, yaml
class SamLoader(yaml.SafeLoader):
    pass
for tag in ("!Ref", "!Sub", "!GetAtt", "!If", "!Equals", "!Not", "!Select", "!Split"):
    key = tag[1:]
    def _ctor(loader, node, k=key):
        val = loader.construct_scalar(node) if isinstance(node, yaml.ScalarNode) else loader.construct_sequence(node)
        return {k: val}
    SamLoader.add_constructor(tag, _ctor)
doc = yaml.load(sys.stdin.read(), Loader=SamLoader)
print(json.dumps(doc))
'@
    $tmpPy = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "bm_parse_tpl_$([guid]::NewGuid().ToString('N')).py")
    try {
        Set-Content -Path $tmpPy -Value $pyCode -Encoding UTF8
        $jsonOut = $trimmed | & $pythonExe $tmpPy | Out-String
        if ($LASTEXITCODE -ne 0 -or -not $jsonOut.Trim()) {
            Fail-WithCode 6 "Failed to parse YAML TemplateBody structurally."
        }
        return ($jsonOut | ConvertFrom-Json)
    } finally {
        Remove-Item -Force $tmpPy -ErrorAction SilentlyContinue
    }
}

function Assert-ChangeSetMatchesPlan($DescObj, [string]$ExpectedArn, [string]$ExpectedStack, [string]$ExpectedSolverUri) {
    if (-not $DescObj.ChangeSetId -or $DescObj.ChangeSetId -ne $ExpectedArn) {
        Fail-WithCode 6 "Change-set ID mismatch: expected '$ExpectedArn', got '$($DescObj.ChangeSetId)'."
    }
    if (-not $DescObj.StackName -or $DescObj.StackName -ne $ExpectedStack) {
        Fail-WithCode 6 "Change-set stack mismatch: expected '$ExpectedStack', got '$($DescObj.StackName)'."
    }
    if ($DescObj.Status -ne "CREATE_COMPLETE" -or $DescObj.ExecutionStatus -ne "AVAILABLE") {
        Fail-WithCode 6 "Change set $ExpectedArn is not executable (Status=$($DescObj.Status), ExecutionStatus=$($DescObj.ExecutionStatus), Reason=$($DescObj.StatusReason))."
    }
    if (-not $DescObj.Parameters) {
        Fail-WithCode 6 "Change set $ExpectedArn is missing required Parameters."
    }
    $solverParams = @($DescObj.Parameters | Where-Object { $_.ParameterKey -eq "SolverImageUri" })
    if ($solverParams.Count -ne 1 -or $solverParams[0].ParameterValue -ne $ExpectedSolverUri) {
        Fail-WithCode 6 "Change-set SolverImageUri parameter must appear once and equal '$ExpectedSolverUri'."
    }
}

function Assert-PackagedSolverTemplate($TemplateObj, $DescObj, [string]$ExpectedSolverUri) {
    $resources = $TemplateObj.Resources
    if (-not $resources -or -not $resources.SolverFunction) {
        Fail-WithCode 6 "Packaged change-set template is missing Resources.SolverFunction."
    }
    $solverFn = $resources.SolverFunction
    if ($solverFn.Metadata) {
        foreach ($badKey in @("Dockerfile", "DockerContext", "DockerTag")) {
            if ($null -ne $solverFn.Metadata.$badKey) {
                Fail-WithCode 6 "Packaged SolverFunction contains conflicting Docker build metadata '$badKey'."
            }
        }
    }
    $props = $solverFn.Properties
    if (-not $props -or $props.PackageType -ne "Image") {
        Fail-WithCode 6 "Packaged SolverFunction must specify Properties.PackageType = Image."
    }
    $imageUri = $props.ImageUri
    if ($null -eq $imageUri) {
        Fail-WithCode 6 "Packaged SolverFunction is missing Properties.ImageUri."
    }
    if ($imageUri -is [string]) {
        if ($imageUri -ne $ExpectedSolverUri) {
            Fail-WithCode 6 "Packaged SolverFunction ImageUri '$imageUri' does not match verified digest URI '$ExpectedSolverUri'."
        }
        return
    }
    $propNames = @($imageUri.PSObject.Properties | ForEach-Object { $_.Name })
    if ($propNames.Count -eq 1 -and $propNames[0] -eq "Ref" -and $imageUri.Ref -eq "SolverImageUri") {
        $solverParams = @($DescObj.Parameters | Where-Object { $_.ParameterKey -eq "SolverImageUri" })
        if ($solverParams.Count -ne 1 -or $solverParams[0].ParameterValue -ne $ExpectedSolverUri) {
            Fail-WithCode 6 "Packaged SolverFunction references SolverImageUri, but change-set parameter does not match '$ExpectedSolverUri'."
        }
        return
    }
    Fail-WithCode 6 "Packaged SolverFunction.Properties.ImageUri is unresolved or uses an unsupported expression."
}

if ($SolverImageUri -notmatch '^([0-9]{12})\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com/([a-z0-9._/-]+)@(sha256:[0-9a-f]{64})$') {
    Fail-WithCode 2 "SolverImageUri must be an immutable ECR digest URI (<account>.dkr.ecr.<region>.amazonaws.com/<repo>@sha256:<64-hex>)."
}
$ecrRegistryId = $Matches[1]
$ecrRegion = $Matches[2]
$ecrRepoName = $Matches[3]
$expectedImageDigest = $Matches[4]

if ($ecrRegion -ne $Region) {
    Fail-WithCode 2 "SolverImageUri ECR region ($ecrRegion) must match target region ($Region)."
}

$callbackUrl = "$($AllowedSpaOrigin.TrimEnd('/'))/callback"
$logoutUrl = "$($AllowedSpaOrigin.TrimEnd('/'))/"
$overrides = @(
    "EnvironmentName=$EnvironmentName",
    "AllowedSpaOrigin=$AllowedSpaOrigin",
    "CognitoCallbackUrl=$callbackUrl",
    "CognitoLogoutUrl=$logoutUrl",
    "CognitoDomainPrefix=$CognitoDomainPrefix",
    "SolverImageUri=$SolverImageUri"
) -join " "

$templateSha256 = Get-FileSha256 $TemplateFile
$dockerfileSha256 = Get-FileSha256 $SolverDockerfile

Write-Host "=== 1. Verifying AWS Caller Identity & Region ==="
$identityRaw = aws sts get-caller-identity --region $Region --output json | Out-String
Assert-LastExitCode "aws sts get-caller-identity"
$identity = $identityRaw | ConvertFrom-Json
if (-not $identity.Account) {
    Fail-WithCode 5 "aws sts get-caller-identity did not return an Account ID."
}
$callerAccountId = [string]$identity.Account

$planDir = Split-Path -Parent $PlanFile
if ($planDir -and -not (Test-Path $planDir)) {
    New-Item -ItemType Directory -Force -Path $planDir | Out-Null
}

if (-not $Execute) {
    if (Test-Path $PlanFile) {
        Remove-Item -Force $PlanFile
    }

    Write-Host "=== 2. Verifying Immutable Solver ECR Image Digest ==="
    $ecrRaw = aws ecr describe-images `
        --region $Region `
        --registry-id $ecrRegistryId `
        --repository-name $ecrRepoName `
        --image-ids "imageDigest=$expectedImageDigest" `
        --output json | Out-String
    Assert-LastExitCode "aws ecr describe-images"
    $ecrInfo = $ecrRaw | ConvertFrom-Json
    $imageDetails = @($ecrInfo.imageDetails)
    if ($imageDetails.Count -ne 1 -or [string]$imageDetails[0].imageDigest -ne $expectedImageDigest) {
        Fail-WithCode 2 "ECR image digest verification failed for $expectedImageDigest."
    }
    $resolvedDigest = [string]$imageDetails[0].imageDigest

    Write-Host "=== 3. Validating SAM Template ($TemplateFile) ==="
    sam validate --template-file $TemplateFile --lint --region $Region
    Assert-LastExitCode "sam validate"

    Write-Host "=== 4. Building API Artifact (Solver Uses Prebuilt ECR Digest) ==="
    sam build --template-file $TemplateFile --use-container
    Assert-LastExitCode "sam build"

    Write-Host "=== 5. Creating CloudFormation Change Set Preview (Creates S3/CFN Preview Artifacts) ==="
    $solverRepoUri = "$ecrRegistryId.dkr.ecr.$ecrRegion.amazonaws.com/$ecrRepoName"
    $prevErrPref = $ErrorActionPreference
    $deployExitCode = 0
    try {
        $ErrorActionPreference = "Continue"
        $deployOutput = (sam deploy `
            --stack-name $StackName `
            --region $Region `
            --resolve-s3 `
            --image-repositories "SolverFunction=$solverRepoUri" `
            --capabilities CAPABILITY_IAM `
            --parameter-overrides $overrides `
            --no-execute-changeset 2>&1 | Out-String)
        $deployExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevErrPref
    }
    if ($deployOutput) {
        Write-Host $deployOutput
    }
    if ($deployExitCode -ne 0) {
        Fail-WithCode $deployExitCode "sam deploy --no-execute-changeset failed with exit code $deployExitCode."
    }

    $arnMatches = [regex]::Matches($deployOutput, 'arn:aws:cloudformation:[a-z0-9-]+:[0-9]{12}:changeSet/[^\s"''`]+') |
        ForEach-Object { $_.Value.TrimEnd('.', ',', ';', ')') } |
        Select-Object -Unique
    if (@($arnMatches).Count -ne 1) {
        Fail-WithCode 6 "Expected exactly one CloudFormation change-set ARN from sam deploy output, found $(@($arnMatches).Count). Refusing to guess from stack change-set list."
    }
    $changeSetArn = [string]@($arnMatches)[0]

    Write-Host "=== 6. Verifying Created Change Set & Packaged Solver Image Reference ==="
    $descRaw = aws cloudformation describe-change-set `
        --stack-name $StackName `
        --change-set-name $changeSetArn `
        --region $Region `
        --output json | Out-String
    Assert-LastExitCode "aws cloudformation describe-change-set"
    $descObj = $descRaw | ConvertFrom-Json
    Assert-ChangeSetMatchesPlan $descObj $changeSetArn $StackName $SolverImageUri

    $tplRaw = aws cloudformation get-template `
        --stack-name $StackName `
        --change-set-name $changeSetArn `
        --template-stage Original `
        --region $Region `
        --output json | Out-String
    Assert-LastExitCode "aws cloudformation get-template"
    $tplResp = $tplRaw | ConvertFrom-Json
    $parsedTpl = ConvertFrom-TemplateBody $tplResp.TemplateBody
    if ($null -eq $parsedTpl) {
        Fail-WithCode 6 "Change-set template body is empty for $changeSetArn."
    }
    Assert-PackagedSolverTemplate $parsedTpl $descObj $SolverImageUri
    $packagedTemplateSha256 = Get-StringSha256 ($parsedTpl | ConvertTo-Json -Depth 20 -Compress)

    @{
        accountId = $callerAccountId
        region = $Region
        stackName = $StackName
        changeSetArn = $changeSetArn
        changeSetStatus = [string]$descObj.Status
        executionStatus = [string]$descObj.ExecutionStatus
        parameterOverrides = $overrides
        solverImageUri = $SolverImageUri
        solverImageDigest = $resolvedDigest
        templateSha256 = $templateSha256
        solverDockerfileSha256 = $dockerfileSha256
        packagedTemplateSha256 = $packagedTemplateSha256
        previewedAtUtc = (Get-Date).ToUniversalTime().ToString("o")
    } | ConvertTo-Json | Set-Content -Path $PlanFile -Encoding UTF8

    Write-Host "Change-set preview ($changeSetArn) verified and recorded in $PlanFile. Re-run with -Execute and identical parameters only after Owner approval."
    exit 0
}

if (-not (Test-Path $PlanFile)) {
    Fail-WithCode 2 "Missing reviewed preview plan file ($PlanFile). Run preview without -Execute first."
}

$savedPlan = Get-Content -Raw -Path $PlanFile | ConvertFrom-Json
$requiredFields = @(
    "accountId", "region", "stackName", "changeSetArn",
    "parameterOverrides", "solverImageUri", "solverImageDigest",
    "templateSha256", "solverDockerfileSha256", "packagedTemplateSha256"
)
foreach ($field in $requiredFields) {
    if (-not $savedPlan.$field) {
        Fail-WithCode 2 "Preview plan file ($PlanFile) is missing required field '$field'. Re-preview before executing."
    }
}

if ($savedPlan.stackName -ne $StackName -or
    $savedPlan.region -ne $Region -or
    $savedPlan.parameterOverrides -ne $overrides -or
    $savedPlan.solverImageUri -ne $SolverImageUri -or
    $savedPlan.solverImageDigest -ne $expectedImageDigest) {
    Fail-WithCode 3 "Parameter, stack, or solver image mismatch against reviewed preview in $PlanFile. Re-preview before executing."
}

if ($savedPlan.templateSha256 -ne $templateSha256 -or
    $savedPlan.solverDockerfileSha256 -ne $dockerfileSha256) {
    Fail-WithCode 4 "Local template or solver Dockerfile changed after preview in $PlanFile. Re-preview before executing."
}

if ($savedPlan.accountId -ne $callerAccountId) {
    Fail-WithCode 5 "AWS caller account ($callerAccountId) does not match previewed account ($($savedPlan.accountId))."
}

Write-Host "=== 2. Verifying Reviewed CloudFormation Change Set Status ==="
$execDescRaw = aws cloudformation describe-change-set `
    --stack-name $StackName `
    --change-set-name $savedPlan.changeSetArn `
    --region $Region `
    --output json | Out-String
Assert-LastExitCode "aws cloudformation describe-change-set"
$execDesc = $execDescRaw | ConvertFrom-Json
Assert-ChangeSetMatchesPlan $execDesc $savedPlan.changeSetArn $StackName $SolverImageUri

$preStackRaw = aws cloudformation describe-stacks --stack-name $StackName --region $Region --output json | Out-String
Assert-LastExitCode "aws cloudformation describe-stacks"
$preStacks = @((($preStackRaw | ConvertFrom-Json).Stacks))
if ($preStacks.Count -lt 1 -or -not $preStacks[0].StackStatus) {
    Fail-WithCode 6 "Unable to determine pre-execution CloudFormation stack status for $StackName."
}
$waitCmd = if ($preStacks[0].StackStatus -eq "REVIEW_IN_PROGRESS") { "stack-create-complete" } else { "stack-update-complete" }

Write-Host "=== 3. Submitting Exact Reviewed Change Set ($($savedPlan.changeSetArn)) ==="
aws cloudformation execute-change-set `
    --stack-name $StackName `
    --change-set-name $savedPlan.changeSetArn `
    --region $Region
Assert-LastExitCode "aws cloudformation execute-change-set"
Write-Host "Change-set execution submitted ($($savedPlan.changeSetArn)). Waiting for CloudFormation stack completion ($waitCmd)..."

aws cloudformation wait $waitCmd --stack-name $StackName --region $Region
Assert-LastExitCode "aws cloudformation wait $waitCmd"

$postStackRaw = aws cloudformation describe-stacks --stack-name $StackName --region $Region --output json | Out-String
Assert-LastExitCode "aws cloudformation describe-stacks"
$postStacks = @((($postStackRaw | ConvertFrom-Json).Stacks))
$postStatus = if ($postStacks.Count -ge 1) { [string]$postStacks[0].StackStatus } else { "" }
if ($postStatus -notin @("CREATE_COMPLETE", "UPDATE_COMPLETE")) {
    Fail-WithCode 6 "Stack $StackName ended in unexpected status '$postStatus' after executing $($savedPlan.changeSetArn)."
}
Write-Host "Deployment confirmed complete ($postStatus)."
