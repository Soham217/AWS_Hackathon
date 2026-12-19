# 11: Privacy and audit hardening

**What to build:** The trust measures not already covered by earlier tickets, plus support for several **Cases** open at once. An audit log records who viewed or acted on each **Case**. All presigned links are short-lived. A check confirms encryption, private access and the 24-hour lifecycle are in effect. Two or more **Cases** can be open together, and each gets its own **Sightings**, alerts and deletion. See ADR 0002 for the retention choice (all frames kept for 24 hours, disclosed in the writeup).

**Blocked by:** 10: Confirmation outputs

**Status:** ready-for-agent

- [x] Every coordinator view or action on a **Case** adds an audit entry with the user and time
- [x] No link handed to a browser or email lives longer than the configured lifetime
- [x] A check script reports the bucket as private, KMS-encrypted and expiring objects at 24 hours
- [x] Two open **Cases** are analyzed independently, and confirming one does not delete the other
- [x] The cost settings (`analysisFps`, `caseTimeoutMinutes`) are enforced with several open **Cases**

## Comments

Implemented. Worker scoring of two Cases against different Portfolios (worker/tests/test_multicase.py::test_each_case_is_scored_against_its_own_portfolio_with_separate_rows) is written in full but skips while Bedrock is blocked (ValidationException: Operation not allowed). S3 CORS still allows * until the Amplify domain exists (scripts/verify-privacy.ps1 reports WARN).
