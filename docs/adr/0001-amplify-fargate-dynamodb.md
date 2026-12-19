# Amplify frontend, one Fargate backend container, DynamoDB instead of SQLite

The frontend is hosted on Amplify (mandatory for the hackathon). The Express API, the 1 Hz drone simulator and the Python video worker run together in one container on ECS Fargate, because a static host cannot run long-lived processes. Data lives in DynamoDB instead of the originally specified SQLite/Prisma, because container disk is ephemeral and DynamoDB is a persistent service we can show as AWS usage.

## Considered Options

- **SQLite on the container disk**: simplest locally, but data is lost on every restart.
- **Lambda for the API and worker**: does not suit the always-running simulator.
