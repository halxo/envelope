---
id: world-systems/living-world-systems
title: Living World Systems Runtime (Zones, Wayfinder, Doors/Inventory, NPCs)
category: world-systems
tags: [zones, wayfinder, objectives, doors, elevators, inventory, datastore, npc, pathfinding]
summary: Use studio_install_world_systems to add zone banners/mood shifts, 3D objective waypoints, doors/elevators/pickups/safe DataStore, and PathfindingService NPCs across multi-zone maps.
---

# Living World Systems Runtime

Multi-zone maps feel lifeless if players wander empty rooms with no direction, static doors, and zero NPCs. Install Envelope's typed `--!strict` runtime modules via `studio_install_world_systems` (which also auto-generates `ReplicatedStorage.EnvelopeRuntime.WorldZonesConfig` straight from `declare_world_layout`!):

1. **Zone Banners & Mood Transitions (`ZoneAtmosphereController` — Client)**:
   - Call `ZoneAtmosphereController.registerZones(WorldZonesConfig.Zones)` and `ZoneAtmosphereController.start()`.
   - Automatically detects tightest-fit zone entry (e.g. stepping from an outdoor courtyard into an indoor bunker), displays a clean HUD zone banner, and tweens Lighting/Atmosphere/ambient audio.

2. **3D Objective Wayfinder (`ObjectiveWayfinder` — Client)**:
   - Call `ObjectiveWayfinder.setObjective("Restore Power", "Flip main breaker in Turbine Wing", WorldZonesConfig.Anchors.Breaker_Anchor.position)`.
   - Renders an on-screen objective card + glowing 3D waypoint chevron + directional beam so players never get lost in large multi-building maps.

3. **Doors, Elevators, Pickups & Studio-Safe DataStore (`WorldInteractionKit` — Server)**:
   - `WorldInteractionKit.bindDoor(doorModel, { mode = "slide", requiredItem = "Keycard_Blue", autoCloseSeconds = 5 })`
   - `WorldInteractionKit.bindPickup(cardModel, "Keycard_Blue", "Blue Security Keycard", 15)`
   - `WorldInteractionKit.bindElevator(liftModel, { floor1Pos, floor2Pos }, 12)`
   - `WorldInteractionKit.createSafeStore("PlayerProgress_v1", { wins = 0, cash = 0 })` — automatically falls back to in-memory storage when Studio API Services are disabled so Play Solo NEVER crashes!

4. **Patrolling / Chasing / Talking NPCs (`NpcPatrolController` — Server)**:
   - `NpcPatrolController.startPatrol(npcModel, { waypoints = { p1, p2, p3 }, aggroRange = 35 })` works on BOTH Humanoid rigs and custom Blender NPC models.
   - `NpcPatrolController.bindDialogue(npcModel, "Chief Engineer", { "Coolant pressure is dropping!", "Check the west valve wing." })` adds instant ProximityPrompt dialogue bubbles.
