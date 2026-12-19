# Checks the privacy and security settings of the SafeHaven AWS resources with READ-ONLY calls (ticket 11).
# Usage: powershell -File scripts\verify-privacy.ps1 [-Profile <name>] [-AmplifyDomain https://main.xxxx.amplifyapp.com]
# Exit code 0 = no FAIL (WARN is allowed), 1 = at least one FAIL.
# The safehaven app profile is deliberately least-privilege and cannot read bucket or IAM settings, so this script
# uses the default CLI profile (an administrator) unless -Profile is given. It never writes anything.
param(
    [string]$Profile = '',
    [string]$AmplifyDomain = $env:AMPLIFY_DOMAIN
)
$ErrorActionPreference = 'Continue'
$env:AWS_CLI_FILE_ENCODING = 'UTF-8'
$root = Split-Path $PSScriptRoot -Parent
$cfg = Get-Content (Join-Path $root 'config\aws.json') -Raw | ConvertFrom-Json
$det = Get-Content (Join-Path $root 'config\detection.json') -Raw | ConvertFrom-Json
$P = @('--region', $cfg.region)
if ($Profile) { $P += @('--profile', $Profile) }
$script:fail = 0
$script:warn = 0
$script:pass = 0

function Report($status, $check, $msg) {
    switch ($status) { 'FAIL' { $script:fail++ } 'WARN' { $script:warn++ } 'PASS' { $script:pass++ } }
    Write-Host ("{0,-5} {1,-34} {2}" -f $status, $check, $msg)
}
function Invoke-Aws { # returns @{ok; out; json}
    $o = & aws @args @P --output json 2>&1 | Out-String
    $r = @{ ok = ($LASTEXITCODE -eq 0); out = $o.Trim(); json = $null }
    if ($r.ok -and $r.out) { try { $r.json = $r.out | ConvertFrom-Json } catch { } }
    $r
}
function Run($check, [scriptblock]$body) {
    try { & $body } catch { Report 'FAIL' $check $_.Exception.Message }
}
function Short($text) { ($text -replace '\s+', ' ').Substring(0, [Math]::Min(200, ($text -replace '\s+', ' ').Length)) }

$bucket = $cfg.bucket
Write-Host "SafeHaven privacy verification (profile=$(if ($Profile) { $Profile } else { 'default' }), region=$($cfg.region), bucket=$bucket)"
Write-Host "Read-only calls only."
Write-Host ''

Run 'S3 block public access' {
    $r = Invoke-Aws s3api get-public-access-block --bucket $bucket
    if (-not $r.ok) { Report 'FAIL' 'S3 block public access' (Short $r.out); return }
    $c = $r.json.PublicAccessBlockConfiguration
    $all = $c.BlockPublicAcls -and $c.IgnorePublicAcls -and $c.BlockPublicPolicy -and $c.RestrictPublicBuckets
    if ($all) { Report 'PASS' 'S3 block public access' 'all four settings are on' }
    else { Report 'FAIL' 'S3 block public access' "not all on: $($c | ConvertTo-Json -Compress)" }
}

Run 'S3 default encryption' {
    $r = Invoke-Aws s3api get-bucket-encryption --bucket $bucket
    if (-not $r.ok) { Report 'FAIL' 'S3 default encryption' (Short $r.out); return }
    $rule = $r.json.ServerSideEncryptionConfiguration.Rules[0]
    $d = $rule.ApplyServerSideEncryptionByDefault
    $keyId = ($cfg.kmsKeyArn -split '/')[-1]
    $problems = @()
    if ($d.SSEAlgorithm -ne 'aws:kms') { $problems += "algorithm is $($d.SSEAlgorithm)" }
    if (-not $d.KMSMasterKeyID -or -not $d.KMSMasterKeyID.EndsWith($keyId)) { $problems += 'key is not the safehaven key' }
    if (-not $rule.BucketKeyEnabled) { $problems += 'bucket key is not enabled' }
    if ($problems) { Report 'FAIL' 'S3 default encryption' ($problems -join '; ') }
    else { Report 'PASS' 'S3 default encryption' 'aws:kms with the safehaven key, bucket key enabled' }
}

Run 'S3 lifecycle (1 day)' {
    $r = Invoke-Aws s3api get-bucket-lifecycle-configuration --bucket $bucket
    if (-not $r.ok) { Report 'FAIL' 'S3 lifecycle (1 day)' (Short $r.out); return }
    $problems = @()
    # A rule that expires every object (no prefix and no tag filter) after at most 1 day.
    $expireAll = @($r.json.Rules | Where-Object {
            $_.Status -eq 'Enabled' -and $_.Expiration.Days -and $_.Expiration.Days -le 1 -and
            (-not $_.Filter -or ((-not $_.Filter.Prefix) -and (-not $_.Filter.Tag) -and (-not $_.Filter.And) -and (-not $_.Filter.ObjectSizeGreaterThan)))
        })
    if ($expireAll.Count -eq 0) { $problems += 'no enabled rule expires all objects (every prefix) after 1 day' }
    $abort = @($r.json.Rules | Where-Object { $_.Status -eq 'Enabled' -and $_.AbortIncompleteMultipartUpload })
    if ($abort.Count -eq 0) { $problems += 'no rule aborts incomplete multipart uploads' }
    if ($problems) { Report 'FAIL' 'S3 lifecycle (1 day)' ($problems -join '; ') }
    else { Report 'PASS' 'S3 lifecycle (1 day)' "rule '$($expireAll[0].ID)' expires every object after $($expireAll[0].Expiration.Days) day; incomplete multipart uploads abort after $($abort[0].AbortIncompleteMultipartUpload.DaysAfterInitiation) day" }
}

Run 'S3 denies non-TLS' {
    $r = Invoke-Aws s3api get-bucket-policy --bucket $bucket
    if (-not $r.ok) { Report 'FAIL' 'S3 denies non-TLS' (Short $r.out); return }
    $doc = $r.json.Policy | ConvertFrom-Json
    $deny = @($doc.Statement | Where-Object {
            $_.Effect -eq 'Deny' -and ($_.Principal -eq '*' -or $_.Principal.AWS -eq '*') -and
            "$($_.Condition.Bool.'aws:SecureTransport')" -eq 'false' -and ($_.Action -contains 's3:*' -or $_.Action -eq 's3:*')
        })
    if ($deny.Count -gt 0) { Report 'PASS' 'S3 denies non-TLS' "statement '$($deny[0].Sid)' denies requests with aws:SecureTransport=false" }
    else { Report 'FAIL' 'S3 denies non-TLS' 'no Deny statement on aws:SecureTransport=false' }
}

Run 'KMS key rotation' {
    $r = Invoke-Aws kms get-key-rotation-status --key-id $cfg.kmsKeyArn
    if (-not $r.ok) { Report 'FAIL' 'KMS key rotation' (Short $r.out); return }
    if ($r.json.KeyRotationEnabled) { Report 'PASS' 'KMS key rotation' "enabled (every $($r.json.RotationPeriodInDays) days)" }
    else { Report 'FAIL' 'KMS key rotation' 'automatic rotation is not enabled' }
}

Run 'DynamoDB encryption' {
    $bad = @(); $kinds = @()
    foreach ($t in $cfg.tables.PSObject.Properties.Value) {
        $r = Invoke-Aws dynamodb describe-table --table-name $t
        if (-not $r.ok) { $bad += "$t ($(Short $r.out))"; continue }
        $sse = $r.json.Table.SSEDescription
        # DynamoDB always encrypts at rest. No SSEDescription means the AWS owned key; ENABLED means a KMS key.
        if ($sse -and $sse.Status -ne 'ENABLED') { $bad += "$t (SSE $($sse.Status))" }
        else { $kinds += $(if ($sse) { 'KMS' } else { 'AWS owned key' }) }
    }
    if ($bad) { Report 'FAIL' 'DynamoDB encryption' ($bad -join '; ') }
    else { Report 'PASS' 'DynamoDB encryption' "all $($kinds.Count) tables encrypted at rest ($((($kinds | Group-Object | ForEach-Object { "$($_.Count) x $($_.Name)" }) -join ', ')))" }
}

Run 'DynamoDB TTL' {
    $bad = @()
    foreach ($name in 'cases', 'sightings', 'matchAlerts', 'auditLog') {
        $t = $cfg.tables.$name
        $r = Invoke-Aws dynamodb describe-time-to-live --table-name $t
        if (-not $r.ok) { $bad += "$t ($(Short $r.out))"; continue }
        $d = $r.json.TimeToLiveDescription
        if ($d.TimeToLiveStatus -notin 'ENABLED', 'ENABLING' -or $d.AttributeName -ne $cfg.ttlAttribute) { $bad += "$t (TTL $($d.TimeToLiveStatus) on '$($d.AttributeName)')" }
    }
    if ($bad) { Report 'FAIL' 'DynamoDB TTL' ($bad -join '; ') }
    else { Report 'PASS' 'DynamoDB TTL' "enabled on cases, sightings, match-alerts and audit-log (attribute $($cfg.ttlAttribute))" }
}

Run 'S3 CORS origins' {
    $r = Invoke-Aws s3api get-bucket-cors --bucket $bucket
    $fixHint = "set AllowedOrigins to the Amplify domain: aws s3api put-bucket-cors --bucket $bucket --cors-configuration file://cors.json  (AllowedOrigins: [""https://<branch>.<appid>.amplifyapp.com""], methods GET/PUT/POST, ExposeHeaders ETag), then rerun with -AmplifyDomain"
    if (-not $r.ok) {
        if ($r.out -match 'NoSuchCORSConfiguration') { Report 'WARN' 'S3 CORS origins' "no CORS configuration: browser uploads to presigned URLs are blocked. $fixHint" }
        else { Report 'FAIL' 'S3 CORS origins' (Short $r.out) }
        return
    }
    $origins = @($r.json.CORSRules | ForEach-Object { $_.AllowedOrigins })
    if ($origins -contains '*') {
        if ($AmplifyDomain) { Report 'FAIL' 'S3 CORS origins' "AllowedOrigins contains '*' but an Amplify domain is configured ($AmplifyDomain). $fixHint" }
        else { Report 'WARN' 'S3 CORS origins' "AllowedOrigins is '*' (no Amplify domain configured yet, so not a FAIL). Before the demo: $fixHint" }
    }
    elseif ($AmplifyDomain -and ($origins -notcontains $AmplifyDomain)) { Report 'FAIL' 'S3 CORS origins' "AllowedOrigins $($origins -join ', ') does not include $AmplifyDomain" }
    else { Report 'PASS' 'S3 CORS origins' "AllowedOrigins: $($origins -join ', ')" }
}

Run 'App policy: no wildcard resource' {
    $r = Invoke-Aws iam get-policy --policy-arn $cfg.iam.policyArn
    if (-not $r.ok) { Report 'FAIL' 'App policy: no wildcard resource' (Short $r.out); return }
    $v = Invoke-Aws iam get-policy-version --policy-arn $cfg.iam.policyArn --version-id $r.json.Policy.DefaultVersionId
    if (-not $v.ok) { Report 'FAIL' 'App policy: no wildcard resource' (Short $v.out); return }
    $bad = @(); $prefix = @()
    foreach ($s in @($v.json.PolicyVersion.Document.Statement)) {
        if ($s.Effect -ne 'Allow') { continue }
        $actions = @($s.Action); $resources = @($s.Resource)
        $touches = @($actions | Where-Object { $_ -match '^(s3|dynamodb|sns|\*)(:|$)' })
        if (-not $touches) { continue }
        foreach ($res in $resources) {
            if ($res -eq '*') { $bad += "$($s.Sid) ($($touches -join ','))" }
            elseif ($res -like '*`**') { $prefix += "$($s.Sid): $res" }
        }
    }
    if ($bad) { Report 'FAIL' 'App policy: no wildcard resource' ("Resource '*' on: " + ($bad -join '; ')) }
    else { Report 'PASS' 'App policy: no wildcard resource' "no Resource '*' for S3, DynamoDB or SNS (policy v$($r.json.Policy.DefaultVersionId.TrimStart('v')); name-prefix patterns only: $($prefix -join ' | '))" }
}

Run 'Access key age (dev user)' {
    $r = Invoke-Aws iam list-access-keys --user-name $cfg.iam.devUser
    if (-not $r.ok) { Report 'FAIL' 'Access key age (dev user)' (Short $r.out); return }
    $keys = @($r.json.AccessKeyMetadata)
    if ($keys.Count -eq 0) { Report 'PASS' 'Access key age (dev user)' 'no access keys'; return }
    $old = @($keys | Where-Object { ((Get-Date).ToUniversalTime() - ([datetime]$_.CreateDate).ToUniversalTime()).TotalDays -gt 90 })
    $ages = ($keys | ForEach-Object { '{0} {1:N0} days old' -f $_.Status, ((Get-Date).ToUniversalTime() - ([datetime]$_.CreateDate).ToUniversalTime()).TotalDays }) -join '; '
    if ($old.Count) { Report 'FAIL' 'Access key age (dev user)' "$($old.Count) key(s) older than 90 days; rotate them ($ages)" }
    else { Report 'PASS' 'Access key age (dev user)' "$($cfg.iam.devUser): $ages (limit 90 days)" }
}

Write-Host ''
Write-Host ("Link lifetime in config: presignedUrlSeconds = {0} (the backend caps every link at this value and at 24 h); audit retention = {1} h" -f $det.presignedUrlSeconds, $(if ($det.audit) { $det.audit.retentionHours } else { '24 (default)' }))
Write-Host ("SUMMARY: {0} PASS, {1} WARN, {2} FAIL" -f $script:pass, $script:warn, $script:fail)
if ($script:fail -gt 0) { Write-Host 'RESULT: FAIL'; exit 1 }
Write-Host 'RESULT: PASS'
exit 0
