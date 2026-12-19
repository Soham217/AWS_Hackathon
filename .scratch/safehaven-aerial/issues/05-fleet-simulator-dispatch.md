# 05: Fleet simulator and Dispatch

**What to build:** One simulated **Drone** shown on a Leaflet map of the venue. A swappable GPS provider (a `simulated` implementation now, a `device` implementation later) supplies its position and altitude. The **Drone** moves along a waypoint loop through its **Patrol Zone** once per second. When a **Case** opens, **Dispatch** sends the nearest available **Drone** toward the last-seen point, where it orbits. When the **Case** ends it returns to its patrol loop. Zones, waypoints, speed, altitude per waypoint, orbit radius and K are all in the simulation config. See the glossary for **Drone**, **Patrol Zone** and **Dispatch**.

**Blocked by:** 02: Walking skeleton, typed Case to Portfolio

**Status:** ready-for-agent

- [ ] The map shows the venue, the **Patrol Zones** and the **Drone**'s live position, updating once per second
- [ ] The **Drone** states are `patrolling`, `dispatched` and `returning`, and the console shows the current one
- [ ] Opening a **Case** dispatches the nearest available **Drone** toward the last-seen point, and it orbits on arrival
- [ ] Closing a **Case** returns the **Drone** to its patrol loop
- [ ] Dispatch picks by distance and supports K greater than 1, even though the demo has one **Drone**
- [ ] Changing the simulation config changes the behaviour with no code change
- [ ] An API test opens a **Case** and observes the **Drone** state changes
