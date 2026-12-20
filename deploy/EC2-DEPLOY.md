# SafeHaven EC2 Deployment

Deploys the entire stack on **one EC2 t3.medium** instance with two separate URLs:

| URL | Who uses it | Access |
|-----|-------------|--------|
| `http://<IP>/report` | Parents (QR code points here) | Public — `/report` only, everything else returns 403 |
| `http://<IP>:8080/console` | Coordinators / authority | Private — full app including `/console` |

Both are served by Nginx. The backend API runs internally on port 3001 and is never exposed directly.

---

## Option A — PowerShell script (needs EC2 IAM permissions)

```powershell
# From the repo root:
powershell -File deploy\launch-ec2.ps1 -AwsProfile <profile-with-ec2-access>

# With SSH key (so you can tail logs):
powershell -File deploy\launch-ec2.ps1 -AwsProfile admin -KeyName my-keypair
```

The script:
1. Finds the latest Amazon Linux 2023 AMI
2. Creates security group `safehaven-sg` (ports 22, 80, 8080)
3. Embeds secrets from `backend/.env` into the userdata
4. Launches the instance
5. Waits for running state and prints both URLs
6. Saves URLs to `config/aws.json`

---

## Option B — AWS Console (manual, no extra IAM permissions needed)

1. **Open** EC2 → Launch Instance in `us-east-1`

2. **AMI**: Amazon Linux 2023 (64-bit x86)

3. **Instance type**: `t3.medium`

4. **Key pair**: select or create one (optional but useful for logs)

5. **Security group**: create new with these inbound rules:
   | Port | Source | Purpose |
   |------|--------|---------|
   | 22   | Your IP | SSH (optional) |
   | 80   | 0.0.0.0/0 | Public (parent / QR) |
   | 8080 | 0.0.0.0/0 | Authority (coordinator) |

6. **Advanced → User data**: paste the content of `deploy/ec2-userdata-filled.sh`
   (generate it by running the helper below)

7. **Launch**

### Generate the filled userdata locally

```powershell
$env = @{}
Get-Content backend\.env | Where-Object { $_ -match '=' } | ForEach-Object {
    $k,$v = $_ -split '=',2; $env[$k.Trim()] = $v.Trim()
}
(Get-Content deploy\ec2-userdata.sh -Raw) `
    -replace '__AWS_ACCESS_KEY_ID__',     $env['AWS_ACCESS_KEY_ID'] `
    -replace '__AWS_SECRET_ACCESS_KEY__', $env['AWS_SECRET_ACCESS_KEY'] `
    -replace '__LLM_BASE_URL__',          $env['LLM_BASE_URL'] `
    -replace '__LLM_MODEL_ID__',          $env['LLM_MODEL_ID'] |
  Set-Content deploy\ec2-userdata-filled.sh
Write-Host "Paste deploy\ec2-userdata-filled.sh into the User data field."
```

> **Security**: `ec2-userdata-filled.sh` contains secrets — it is in `.gitignore` and must never be committed.

---

## After launch

The userdata script takes **8–12 minutes** to complete (npm install + two Vite builds).  
Check progress:

```bash
ssh -i key.pem ec2-user@<IP> 'tail -f /var/log/safehaven-deploy.log'
```

When complete you'll see:

```
SafeHaven deployed successfully!
  PUBLIC  (QR / parent):   http://<IP>/report
  AUTHORITY (coordinator): http://<IP>:8080/console
  Backend health:          http://<IP>/api/health
```

---

## QR codes

Generate a QR code pointing to `http://<IP>/report`.  
Scanning it opens the parent report form directly — `/console` is not reachable on port 80.

```bash
# If you have qrencode installed:
qrencode -o qr-public.png "http://<IP>/report"
```

Or use `scripts/make-zone-qr.mjs` which already generates zone-specific QR codes.

---

## Redeploy (after code changes)

```bash
ssh -i key.pem ec2-user@<IP>

# Pull latest code
cd /opt/safehaven && git pull

# Rebuild backend
cd backend && npm run build
sudo systemctl restart safehaven-backend

# Rebuild frontend
cd /opt/safehaven/frontend
PUBLIC_IP=$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4)
VITE_API_BASE_URL=http://$PUBLIC_IP npx vite build --outDir /var/www/safehaven-public
VITE_API_BASE_URL=http://$PUBLIC_IP:8080 npx vite build --outDir /var/www/safehaven-authority
```

---

## Stop / terminate

Stop (data preserved): EC2 Console → Instance → Stop  
Terminate (deletes instance): EC2 Console → Instance → Terminate  
Data in DynamoDB and S3 is not affected.
