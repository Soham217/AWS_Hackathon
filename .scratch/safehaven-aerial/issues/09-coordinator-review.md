# 09: Coordinator review

**What to build:** The **Central Coordinator**'s decision workflow. Match Alerts are listed ranked by **Match Score**. The coordinator can confirm (the decision itself is recorded here, the outputs come in ticket 10) or dismiss each one. A dismissal keeps the **Case** open and the same **Sighting** does not immediately re-alert. A **Case** can also be closed manually as "found elsewhere", and it closes automatically after `caseTimeoutMinutes` (default 30). The console states that Rekognition is less reliable on children and that human confirmation is required.

**Blocked by:** 06: Video analysis to first Match Alert (description only)

**Status:** ready-for-agent

- [ ] Match Alerts are listed highest **Match Score** first
- [ ] Dismissing an alert leaves the **Case** open and analysis continuing
- [ ] A dismissed **Sighting** does not re-alert immediately
- [ ] A **Case** can be closed manually as "found elsewhere"
- [ ] A **Case** closes automatically at the configured timeout
- [ ] The console shows the human-confirmation notice
- [ ] API tests cover dismiss, manual close and timeout
