# SafeHaven Aerial

Finds lost children at crowded winter events by dispatching patrolling drones to the area where a child was last seen, and presenting ranked sightings to a person who confirms or dismisses them.

## Language

**Case**:
A missing-child report raised by a **Parent**, holding the child's **Portfolio** and last-seen area until the child is found or the retention period ends.
_Avoid_: Ticket, complaint, request

**Parent**:
The person who raises a **Case** by scanning the venue QR code. Also covers any guardian.
_Avoid_: Reporter, user, complainant

**Portfolio**:
The structured description of the missing child: the reference photo (when given) and the physical and clothing details extracted from the **Parent**'s spoken description.
_Avoid_: Profile, child details

**Central Coordinator**:
The event staff member who receives every **Case**, oversees the drones, and confirms or dismisses each **Match Alert**.
_Avoid_: Organizer, admin, security

**Drone**:
An aerial camera unit that patrols a **Patrol Zone**, can be diverted to scan a **Case**'s last-seen area, then returns to patrol.
_Avoid_: UAV, bot

**Patrol Zone**:
A predefined area of the venue that a **Drone** covers while no **Case** needs it.
_Avoid_: Sector, beat

**Dispatch**:
Sending the nearest available **Drones** to a **Case**'s last-seen area.
_Avoid_: Assignment, deployment

**Candidate**:
A person seen in a drone frame who is being compared against a **Portfolio**.
_Avoid_: Detection, suspect

**Sighting**:
A **Candidate** followed across consecutive frames from a single **Drone**. A **Match Alert** is raised only when enough frames of one **Sighting** score above the match threshold.
_Avoid_: Track, detection

**Match Score**:
A single confidence value for how well a **Candidate** fits a **Portfolio**. It combines every kind of evidence available (face match and description match) in one prediction.
_Avoid_: Confidence, pass-1/pass-2 score

**Match Alert**:
A ranked **Candidate** shown to the **Central Coordinator** with its annotated frame, estimated location, and reasoning, awaiting confirmation or dismissal.
_Avoid_: Hit, notification

**Confirmation**:
The **Central Coordinator**'s decision that a **Match Alert** is the missing child. It triggers alerts, an announcement, and the **Drones**' return to patrol.
_Avoid_: Verification, approval
