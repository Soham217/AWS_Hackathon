# 02: Walking skeleton, typed Case to Portfolio

**What to build:** The thinnest end-to-end path. A **Parent** types a description of a missing child and submits it. The Express API (layered: routes, controllers, services, utilities) creates a **Case** in DynamoDB. Bedrock (Nova 2 Lite) extracts a structured **Portfolio** from the text, in Hindi or English. A **Central Coordinator** signs in through Cognito and sees the **Case** and its **Portfolio** in a React console. The API-level test harness, calling the real AWS services, is set up here so later tickets can add tests at the same seam.

**Blocked by:** 01: AWS foundation

**Status:** ready-for-agent

- [ ] Submitting a typed English description creates a **Case** with a structured **Portfolio** (clothing, colours, backpack, height, age, other details)
- [ ] Submitting a typed Hindi description produces the same structured **Portfolio**
- [ ] The console requires a Cognito login and lists open **Cases** with their **Portfolio**
- [ ] An unauthenticated request to a coordinator endpoint is rejected
- [ ] An API test creates a **Case** and asserts on the stored **Portfolio**, using the real services
- [ ] The Bedrock model ID is read from the detection config
