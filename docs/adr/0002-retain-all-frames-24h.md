# Keep all raw drone video and frames for 24 hours

We store every raw video chunk and extracted frame, not only frames that produced a match, and rely on the S3 24-hour lifecycle rule plus deletion when a child is found. Bystanders' faces are therefore retained for up to 24 hours. We accepted this because it keeps the demo and audit trail complete, and we state it openly in the writeup instead of claiming minimal retention.

## Considered Options

- **Keep only frames that produce a Match Alert and discard other crops in memory**: better for bystander privacy, rejected for this build to keep every analysis step reviewable.
