# 12: Voice intake

**What to build:** Spoken descriptions. A browser recorder on the intake page sends audio to a `TranscriptionProvider` interface. The Amazon Transcribe implementation, with language identification between English and Hindi, turns it into text. Bedrock then extracts the **Portfolio** as in ticket 02. Typed text keeps working throughout. This ticket can start only once the team's Transcribe access is active (earlier calls returned a subscription error).

**Blocked by:** 04: Full Parent intake (and Transcribe access being enabled on the account)

**Status:** ready-for-agent

- [ ] The intake page records a spoken description and shows the transcript for the **Parent** to review
- [ ] Hindi speech and English speech are each detected automatically and transcribed
- [ ] The **Portfolio** is extracted from the transcript the same way as from typed text
- [ ] The Transcribe implementation sits behind the provider interface, and typed text still works with no provider
- [ ] An API test submits a real Hindi audio sample and an English one and asserts on the **Portfolio**
