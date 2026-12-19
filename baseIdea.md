# Project Spec: SafeHaven Aerial — Autonomous Drone-Based Lost Child Detection System

## 1. Objective
Build a full-stack web application that helps event organizers locate lost children in crowded winter fairs, Christmas markets, and festivals using a fleet of continuously patrolling aerial drones. Parents submit a missing child report via QR code and regional-language voice input. Once a request is raised, nearby patrolling drones around the last-seen region are dispatched to scan the area, and the system returns ranked, human-verifiable match alerts plotted on a simulated GPS map with instant notifications.

**Crucial Hackathon Requirement:** AWS services (S3, Rekognition, Bedrock, SNS) must be actively wired and invoked during the demo, not mocked.

---

## 2. Technical Stack
- **Frontend:** React (Vite) + Tailwind CSS + Leaflet (for simulated GPS map & live drone fleet tracking) + Axios
- **Backend API:** TypeScript (Express, **CommonJS** `require` syntax) with layered architecture (`routes/`, `controllers/`, `services/`, `utils/`)
- **Video Processing Worker:** Python (`opencv-python`, `ffmpeg-python`, `boto3`) invoked as a subprocess or lightweight FastAPI microservice for frame extraction and person cropping
- **Cloud & AI Services (AWS):**
  - **Amazon S3:** Storage for reference photos, raw drone video chunks, and extracted frames (configure an S3 lifecycle rule to auto-delete objects after 24 hours for privacy).
  - **Amazon Rekognition:** `CompareFaces` (matching reference photo against cropped faces in drone frames) and `DetectLabels` (fallback person detection).
  - **Amazon Bedrock:** Multimodal vision model (e.g., Claude 3 / Nova Lite) to match clothing, jacket color, backpack, and height cues from the parent's structured description when the child's face is occluded or too small from aerial angles.
  - **Amazon SNS:** Instant alert dispatch (email/SMS) to event security when a human verifies a match.
- **Database:** SQLite or PostgreSQL (via Prisma) — use SQLite for fastest local hackathon setup to store `cases`, `drones`, `videos`, and `matches`.

---

## 3. End-to-End Flow

1. **Case Creation:** A parent scans a QR code at the venue, uploads a reference photo (optional), and uses voice input in their regional language to describe the missing child and last-seen area. AI extracts the key physical and clothing details to create a structured missing child portfolio.

2. **Continuous Drone Patrol:** A fleet of drones continuously patrols predefined zones across the event area, broadcasting their live locations and availability status.

3. **Proximity Dispatch:** When the missing child request is raised, the system identifies the nearest patrolling drones around the last-seen region and sends them a scan request with the target zone coordinates.

4. **Arrival & Scanning:** After receiving the request, the selected drones divert from their patrol routes, fly to the target area, and begin scanning the region by capturing and streaming aerial footage.

5. **Two-Pass AI Detection:**
   - Incoming frames are checked for a facial match against the child's reference photo via Amazon Rekognition (`CompareFaces`). Including the parent's text description (clothing, jacket color, backpack, height cues) via Amazon Bedrock.



6. **GPS Estimation & Ranking:** Any detected matches are annotated with bounding boxes, assigned estimated GPS coordinates based on the drone's position and frame timestamp, and ranked by confidence score.

7. **Human Verification:** Event organizers review the ranked match alerts, annotated previews, reasoning, and live drone locations on the map, then choose to **Confirm** or **Dismiss** each match.

8. **Alert Dispatch & Return to Patrol:** Confirming a match triggers an instant alert via Amazon SNS to event security and parent with the child's details, zone, timestamp, Google Maps link, and annotated frame link, while the assigned drones return to their normal patrol routes.

9. And there would be an automated announcement in the regional language, through a loudspeaker, describing the child’s portfolio helping people to identify the children as well. 


