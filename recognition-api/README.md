# SafeHaven Recognition API

CPU-only face recognition microservice using **ArcFace** (InsightFace `buffalo_sc` model).  
No GPU, no AWS Rekognition, no cost per call.

## Why ArcFace and not Hopfield/Boltzmann networks?

| Model | Real-photo accuracy | CPU speed | Why rejected |
|---|---|---|---|
| Hopfield Network | ❌ Poor | Fast | Designed for binary patterns (28×28 bitmaps). Collapses on photographic images with lighting and pose variation. |
| Boltzmann Machine (RBM) | ❌ Poor | Slow | Generative model; not discriminative. Can't compare two arbitrary face images. |
| **ArcFace (InsightFace)** | ✅ Excellent | ~80 ms/image | Discriminatively trained on 5M faces. Produces 512-dim embeddings that cosine-compare correctly across poses, lighting, and partial occlusion. |

ArcFace is what AWS Rekognition runs internally. Running it ourselves costs only the EC2 instance.

## Model: `buffalo_sc`

- **Detector**: `det_500m` — MobileNet-based, 500K params
- **Recognition**: `w600k_mbf` — MobileNet ArcFace trained on 600K identities
- **Total size**: ~95 MB (baked into the Docker image)
- **RAM required**: ~300 MB
- **Latency (CPU, t3.micro)**: ~80–150 ms per image pair

## API Endpoints

### `POST /enroll`
Upload a reference photo (parent's photo of the child).  
Returns a 512-dim embedding. Store it in your database.

```bash
curl -X POST http://HOST:8000/enroll \
  -F "image=@child_photo.jpg"
# → {"embedding": [...512 floats...], "face_found": true, "message": "ok"}
```

### `POST /match`
Compare a stored embedding against a candidate video crop.

```bash
curl -X POST http://HOST:8000/match \
  -H "Content-Type: application/json" \
  -d '{
    "reference_embedding": [...512 floats from /enroll...],
    "candidate_image_b64": "<base64 JPEG crop from video>"
  }'
# → {"similarity": 78.4, "face_found": true, "message": "ok"}
```

`similarity` is 0–100. The backend uses `minFaceSimilarity` (default 80) as the threshold.

### `POST /match-images`
Convenience: upload both images directly (useful for testing).

```bash
curl -X POST http://HOST:8000/match-images \
  -F "reference=@reference.jpg" \
  -F "candidate=@crop.jpg"
# → {"similarity": 82.1, "face_found": true, "message": "ok"}
```

### `GET /health`
```bash
curl http://HOST:8000/health
# → {"status": "ok", "model": "buffalo_sc"}
```

Interactive docs: `http://HOST:8000/docs`

## Deploy

### Docker (local test)
```bash
cd recognition-api
docker build -t safehaven-recognition .
docker run -p 8000:8000 safehaven-recognition
```

### EC2 (same approach as the qwen model)
```bash
chmod +x deploy.sh
./deploy.sh <EC2_PUBLIC_IP> ~/.ssh/your-key.pem
```

Recommended instance: **t3.small** (2 vCPU, 2 GB RAM) or larger.  
Open port 8000 in the security group.

## Wiring into the backend

Set the env var:
```
RECOGNITION_API_URL=http://<EC2_IP>:8000
```

The backend `face.py` will call `/enroll` when photos are uploaded and `/match` per candidate crop,  
replacing the Rekognition `SearchFacesByImage` call.

## Security note

The endpoint has no auth in this version — whitelist the EC2 security group to only accept  
requests from the backend's IP. Do not expose port 8000 to the public internet.
