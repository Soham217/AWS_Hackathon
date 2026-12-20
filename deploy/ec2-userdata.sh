#!/bin/bash
# SafeHaven EC2 UserData - runs once on first boot as root.
# Deploys:
#   Port 80   -> PUBLIC (parent / QR-code access) - /report only
#   Port 8080 -> AUTHORITY (coordinator console)  - all routes
#   Port 3001 -> Backend API (internal, proxied by nginx - NOT exposed externally)
#
# Placeholders substituted by launch-ec2.ps1 before launch:
#   __AWS_ACCESS_KEY_ID__   __AWS_SECRET_ACCESS_KEY__
#   __LLM_BASE_URL__        __LLM_MODEL_ID__

set -euxo pipefail
exec > /var/log/safehaven-deploy.log 2>&1

# ── 1. Get public IP from instance metadata ───────────────────────────────
PUBLIC_IP=$(curl -s --retry 5 http://169.254.169.254/latest/meta-data/public-ipv4)
echo "Public IP: $PUBLIC_IP"

# ── 2. System packages ────────────────────────────────────────────────────
yum update -y
yum install -y git nginx nodejs npm

# node/npm from amazon extras or nvm if version too old
node --version || {
  curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
  yum install -y nodejs
}

# ── 3. Clone repo ─────────────────────────────────────────────────────────
cd /opt
git clone https://github.com/Soham217/AWS_Hackathon.git safehaven
cd /opt/safehaven

# ── 4. Backend .env ───────────────────────────────────────────────────────
cat > /opt/safehaven/backend/.env <<BACKENV
AWS_ACCESS_KEY_ID=__AWS_ACCESS_KEY_ID__
AWS_SECRET_ACCESS_KEY=__AWS_SECRET_ACCESS_KEY__
AWS_REGION=us-east-1
LLM_BASE_URL=__LLM_BASE_URL__
LLM_MODEL_ID=__LLM_MODEL_ID__
CORS_ORIGINS=http://${PUBLIC_IP},http://${PUBLIC_IP}:8080,http://localhost:5173
BACKENV

chmod 600 /opt/safehaven/backend/.env

# ── 5. Build and start backend ────────────────────────────────────────────
cd /opt/safehaven/backend
npm ci
npm run build
chown -R ec2-user:ec2-user /opt/safehaven

cat > /etc/systemd/system/safehaven-backend.service <<SVC
[Unit]
Description=SafeHaven Backend API
After=network.target

[Service]
Type=simple
User=ec2-user
WorkingDirectory=/opt/safehaven/backend
EnvironmentFile=/opt/safehaven/backend/.env
ExecStart=/usr/bin/node dist/server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=PORT=3001
Environment=SAFEHAVEN_CONFIG_DIR=/opt/safehaven/config

[Install]
WantedBy=multi-user.target
SVC

systemctl daemon-reload
systemctl enable --now safehaven-backend

# ── 6. Build frontend ─────────────────────────────────────────────────────
cd /opt/safehaven/frontend
npm ci

# PUBLIC build — API proxied via nginx on port 80
VITE_API_BASE_URL=http://${PUBLIC_IP} \
VITE_COGNITO_USER_POOL_ID=us-east-1_SsBHuttqP \
VITE_COGNITO_CLIENT_ID=l01aehmn7cage5dng2ol1qnbs \
VITE_MAPPLS_KEY=nvpohhnwgbvhxhrbmzvmudlndlwgjstwqlxr \
  npx vite build --outDir /var/www/safehaven-public

# AUTHORITY build — API proxied via nginx on port 8080
VITE_API_BASE_URL=http://${PUBLIC_IP}:8080 \
VITE_COGNITO_USER_POOL_ID=us-east-1_SsBHuttqP \
VITE_COGNITO_CLIENT_ID=l01aehmn7cage5dng2ol1qnbs \
VITE_MAPPLS_KEY=nvpohhnwgbvhxhrbmzvmudlndlwgjstwqlxr \
  npx vite build --outDir /var/www/safehaven-authority

chown -R nginx:nginx /var/www/safehaven-public /var/www/safehaven-authority

# ── 7. Nginx config ───────────────────────────────────────────────────────
cat > /etc/nginx/nginx.conf <<'NGINXMAIN'
user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log warn;
pid /run/nginx.pid;
events { worker_connections 1024; }
http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;
    sendfile on;
    keepalive_timeout 65;
    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml text/javascript;
    include /etc/nginx/conf.d/*.conf;
}
NGINXMAIN

# ── Port 80: PUBLIC — parent / QR-code access (/report only) ─────────────
cat > /etc/nginx/conf.d/public.conf <<'PUBCONF'
server {
    listen 80 default_server;
    server_name _;
    root /var/www/safehaven-public;
    index index.html;

    # Root → redirect to /report
    location = / { return 301 /report; }

    # Proxy API to backend
    location /api/ {
        proxy_pass         http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header   Host $host;
        proxy_set_header   X-Real-IP $remote_addr;
        proxy_read_timeout 300s;
        client_max_body_size 20m;
    }

    # SPA — /report and sub-paths
    location /report {
        try_files $uri $uri/ /index.html;
    }

    # Static assets
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff2?|ttf|eot)$ {
        expires 1d;
        try_files $uri =404;
    }

    # Block everything else
    location / { return 403; }
}
PUBCONF

# ── Port 8080: AUTHORITY — coordinator console (all routes) ───────────────
cat > /etc/nginx/conf.d/authority.conf <<'AUTHCONF'
server {
    listen 8080;
    server_name _;
    root /var/www/safehaven-authority;
    index index.html;

    # Proxy API to backend
    location /api/ {
        proxy_pass         http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header   Host $host;
        proxy_set_header   X-Real-IP $remote_addr;
        proxy_read_timeout 300s;
        client_max_body_size 20m;
    }

    # SPA fallback for all routes
    location / {
        try_files $uri $uri/ /index.html;
    }

    # Static assets
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff2?|ttf|eot)$ {
        expires 1d;
        try_files $uri =404;
    }
}
AUTHCONF

nginx -t
systemctl enable --now nginx

# ── 8. Done ───────────────────────────────────────────────────────────────
echo "======================================================"
echo "SafeHaven deployed successfully!"
echo ""
echo "  PUBLIC  (QR / parent):   http://${PUBLIC_IP}/report"
echo "  AUTHORITY (coordinator): http://${PUBLIC_IP}:8080/console"
echo "  Backend health:          http://${PUBLIC_IP}/api/health"
echo "======================================================"
