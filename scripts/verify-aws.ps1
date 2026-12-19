# Verifies SafeHaven AWS foundation with REAL calls under the `safehaven` CLI profile.
# Usage: powershell -File scripts\verify-aws.ps1
$ErrorActionPreference = 'Continue'
$env:AWS_CLI_FILE_ENCODING = 'UTF-8'
$root = Split-Path $PSScriptRoot -Parent
$cfg = Get-Content (Join-Path $root 'config\aws.json') -Raw | ConvertFrom-Json
$P = @('--profile', 'safehaven', '--region', $cfg.region)
$tmp = Join-Path $env:TEMP ("safehaven-verify-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $tmp | Out-Null
$script:fail = 0

function Report($svc, $status, $msg) {
    if ($status -eq 'FAIL') { $script:fail++ }
    Write-Host ("{0,-9} {1,-8} {2}" -f $status, $svc, $msg)
}
function Invoke-Aws { # returns @{ok; out}
    $o = & aws @args @P 2>&1 | Out-String
    @{ ok = ($LASTEXITCODE -eq 0); out = $o.Trim() }
}
function Run($svc, [scriptblock]$body) {
    try { & $body } catch { Report $svc 'FAIL' $_.Exception.Message }
}

Write-Host "SafeHaven AWS verification (profile=safehaven, region=$($cfg.region))"

# Test image (stable public photo, picsum id 237)
$img = Join-Path $tmp 'test.jpg'
Invoke-WebRequest 'https://picsum.photos/id/237/400/300' -OutFile $img -UseBasicParsing

Run 'S3' {
    $f = Join-Path $tmp 's3.txt'; Set-Content $f 'safehaven-verify' -NoNewline
    $k = 'verify/test.txt'
    $r = Invoke-Aws s3api put-object --bucket $cfg.bucket --key $k --body $f --output json
    if (-not $r.ok) { throw $r.out }
    $g = Invoke-Aws s3api head-object --bucket $cfg.bucket --key $k --output json
    if (-not $g.ok) { throw $g.out }
    $h = $g.out | ConvertFrom-Json
    $out = Join-Path $tmp 's3.out'
    $d = Invoke-Aws s3api get-object --bucket $cfg.bucket --key $k $out
    $body = if (Test-Path $out) { Get-Content $out -Raw } else { '' }
    Invoke-Aws s3api delete-object --bucket $cfg.bucket --key $k | Out-Null
    if ($h.ServerSideEncryption -eq 'aws:kms' -and $h.SSEKMSKeyId -eq $cfg.kmsKeyArn -and $body -eq 'safehaven-verify') {
        Report 'S3' 'PASS' "put/get/delete OK, SSE-KMS (alias/safehaven key), BucketKeyEnabled=$($h.BucketKeyEnabled)"
    } else { Report 'S3' 'FAIL' "unexpected encryption/body: $($g.out)" }
}

Run 'DynamoDB' {
    $t = $cfg.tables.cases
    $item = '{"caseId":{"S":"verify-case"},"note":{"S":"x"}}'
    $itemF = Join-Path $tmp 'item.json'; [IO.File]::WriteAllText($itemF, $item)
    $r = Invoke-Aws dynamodb put-item --table-name $t --item "file://$itemF"; if (-not $r.ok) { throw $r.out }
    $keyF = Join-Path $tmp 'key.json'; [IO.File]::WriteAllText($keyF, '{"caseId":{"S":"verify-case"}}')
    $g = Invoke-Aws dynamodb get-item --table-name $t --key "file://$keyF" --consistent-read --output json
    $del = Invoke-Aws dynamodb delete-item --table-name $t --key "file://$keyF"
    if ($g.ok -and $g.out -match 'verify-case' -and $del.ok) { Report 'DynamoDB' 'PASS' "put/get/delete on $t" }
    else { Report 'DynamoDB' 'FAIL' "$($g.out) $($del.out)" }
}

Run 'Rekognition' {
    $r = Invoke-Aws rekognition detect-labels --image-bytes "fileb://$img" --max-labels 5 --query 'Labels[].Name' --output text
    if ($r.ok -and $r.out) { Report 'Rekognition' 'PASS' "DetectLabels: $($r.out -replace '\s+', ', ')" }
    else { Report 'Rekognition' 'FAIL' $r.out }
}

Run 'Bedrock' {
    # The model provider in use is config/detection.json llm.provider (ADR 0004); scripts\verify-llm.ps1 checks that one.
    # This step checks Amazon Bedrock itself, which matters for switching back to it.
    $det = Get-Content (Join-Path $root 'config\detection.json') -Raw | ConvertFrom-Json
    $inUse = if ($det.PSObject.Properties['llm']) { $det.llm.provider } else { 'bedrock' }
    Write-Host "          (model provider in use: $inUse; this step checks Bedrock, the switch-back target)"
    $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($img))
    $mT = Join-Path $tmp 'mt.json'; [IO.File]::WriteAllText($mT, '[{"role":"user","content":[{"text":"Reply with the single word: ready"}]}]')
    $mI = Join-Path $tmp 'mi.json'
    [IO.File]::WriteAllText($mI, '[{"role":"user","content":[{"image":{"format":"jpeg","source":{"bytes":"' + $b64 + '"}}},{"text":"In five words or fewer, what animal is in this image?"}]}]')
    $ic = Join-Path $tmp 'ic.json'; [IO.File]::WriteAllText($ic, '{"maxTokens":60,"temperature":0}')
    $mid = $cfg.bedrockModelId
    $t = Invoke-Aws bedrock-runtime converse --model-id $mid --messages "file://$mT" --inference-config "file://$ic" --output json
    $i = Invoke-Aws bedrock-runtime converse --model-id $mid --messages "file://$mI" --inference-config "file://$ic" --output json
    foreach ($x in @(@('text', $t), @('image', $i))) {
        if ($x[1].ok) {
            $j = $x[1].out | ConvertFrom-Json
            $txt = ($j.output.message.content | ForEach-Object { $_.text }) -join ' '
            Report 'Bedrock' 'PASS' "Converse $mid ($($x[0])): $($txt.Trim())"
        } else { Report 'Bedrock' 'FAIL' "Converse $($x[0]): $($x[1].out)" }
    }
}

Run 'SNS' {
    $r = Invoke-Aws sns publish --topic-arn $cfg.snsTopicArn --message 'SafeHaven verify-aws test message (no action needed)' --subject 'SafeHaven verify' --query MessageId --output text
    if ($r.ok) { Report 'SNS' 'PASS' "published MessageId $($r.out) to safehaven-alerts" } else { Report 'SNS' 'FAIL' $r.out }
}

Run 'Polly' {
    $mp3 = Join-Path $tmp 'polly.mp3'
    $tf = Join-Path $tmp 'hi.txt'; [IO.File]::WriteAllText($tf, ([string]::Join('', [char[]](0x0928,0x092E,0x0938,0x094D,0x0924,0x0947,0x002C,0x0020,0x092F,0x0939,0x0020,0x092A,0x0930,0x0940,0x0915,0x094D,0x0937,0x0923,0x0020,0x0939,0x0948,0x0964))), (New-Object Text.UTF8Encoding $false))
    $r = Invoke-Aws polly synthesize-speech --engine neural --language-code hi-IN --voice-id Kajal --output-format mp3 --text "file://$tf" $mp3 --output json
    if ($r.ok -and (Test-Path $mp3) -and (Get-Item $mp3).Length -gt 1000) {
        Report 'Polly' 'PASS' "Kajal/neural/hi-IN mp3 $((Get-Item $mp3).Length) bytes"
    } else { Report 'Polly' 'FAIL' $r.out }
    Remove-Item $mp3 -ErrorAction SilentlyContinue
}

Run 'Transcribe' {
    $r = Invoke-Aws transcribe get-transcription-job --transcription-job-name safehaven-verify-nonexistent
    if ($r.out -match 'BadRequest|NotFound') { Report 'Transcribe' 'PASS' 'service active (job not found, as expected)' }
    elseif ($r.out -match 'SubscriptionRequired') { Report 'Transcribe' 'SKIPPED' 'known: SubscriptionRequiredException (account not subscribed)' }
    else { Report 'Transcribe' 'FAIL' $r.out }
}

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
if ($script:fail -gt 0) { Write-Host "RESULT: $script:fail FAIL"; exit 1 } else { Write-Host 'RESULT: all required checks passed'; exit 0 }

