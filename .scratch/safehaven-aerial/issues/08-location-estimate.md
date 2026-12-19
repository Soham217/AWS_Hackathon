# 08: Location estimate

**What to build:** Every **Match Alert** gets an estimated ground location. The estimator takes the **Drone**'s simulated position and its altitude at that moment, the configured camera pitch (default straight down) and field of view, and projects the **Candidate**'s bounding-box center onto flat ground. The console shows a pin with an error radius on the map and labels it as an estimate.

**Blocked by:** 05: Fleet simulator and Dispatch, 06: Video analysis to first Match Alert (description only)

**Status:** ready-for-agent

- [ ] Each **Match Alert** shows a pin and an error radius on the map
- [ ] The location uses the altitude of the **Drone** at the frame's moment, so a different altitude gives a different result
- [ ] Camera pitch and field of view come from the simulation config
- [ ] A direct test with known position, altitude, pitch, field of view and box position checks the projected coordinates
- [ ] The UI labels the location as an estimate
