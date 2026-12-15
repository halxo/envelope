export type RunnerProfile =
  | "claude-code"
  | "anthropic-api"
  | "antigravity"
  | "external-mcp";

export type AssetTier = "critical" | "standard";

export type AssetRole = "environment" | "hero" | "dressing";

export type AssetStatus =
  | "declared"
  | "modeled"
  | "critiquing"
  | "needs_revision"
  | "ready_for_approval"
  | "approved"
  | "exported";

export interface EnvelopeConfig {
  bridge: {
    host: string;
    port: number;
    mcpAuthToken?: string;
  };
  gemini: {
    apiKeyEnv: string;
    apiKey: string;
    promptRefinerModel: string;
    visualCriticModel: string;
    maxRetries: number;
  };
  runner: {
    activeProfile: RunnerProfile;
    claudeCodeCommand: string;
    antigravityCommand: string;
    anthropicApiKeyEnv: string;
    anthropicApiKey: string;
    anthropicModel: string;
    continueSessionsPerPlace: boolean;
  };
  blender: {
    mode: "socket" | "mcp-stdio";
    host: string;
    port: number;
    mcpCommand: string;
    mcpArgs: string[];
    renderEngine: string;
    renderResolution: number;
  };
  critique: {
    criticalMinPasses: number;
    criticalMaxPasses: number;
    standardMinPasses: number;
    pauseBeforeExport: boolean;
  };
  roblox: {
    openCloudApiKeyEnv: string;
    openCloudApiKey: string;
    creatorType: "user" | "group";
    creatorId: string;
    stagingDir: string;
    allowLuauExecution: boolean;
    allowPlaytestVerification: boolean;
  };
  vault: {
    rootDir: string;
    defaultStyle: string;
    autoCacheReferences: boolean;
    placeStyleOverrides: Record<string, string>;
  };
}

export interface StudioInstanceSummary {
  name: string;
  className: string;
  path: string;
  children?: StudioInstanceSummary[];
  childCount?: number;
  truncated?: boolean;
}

export interface StudioSelectedInstance {
  name: string;
  className: string;
  path: string;
  properties: Record<string, unknown>;
  source?: string;
}

export interface StudioScriptEntry {
  name: string;
  className: "Script" | "LocalScript" | "ModuleScript";
  path: string;
  lineCount: number;
  summary?: string;
  source?: string;
}

export interface SmartStudioSnapshot {
  placeId: string;
  placeName: string;
  capturedAt: string;
  activeStyleId: string;
  selection: StudioSelectedInstance[];
  dataModelTree: StudioInstanceSummary[];
  scripts: StudioScriptEntry[];
  lighting: Record<string, unknown>;
  recentOutputLogs: StudioLogEntry[];
}

export interface StudioLogEntry {
  timestamp: number;
  message: string;
  messageType: "Output" | "Info" | "Warning" | "Error";
}

export interface RefinedPromptResult {
  id: string;
  originalPrompt: string;
  refinedPrompt: string;
  assumedDefaults: string[];
  activeStyleId: string;
  styleOverridden: boolean;
  identifiedCriticalAssets: string[];
  modelUsed: string;
  iteration: number;
  tweakNote?: string;
  createdAt: string;
}

export interface ReferenceImageEntry {
  id: string;
  title: string;
  url: string;
  license: string;
  sourcePage: string;
  focus: string;
  caption: string;
  localPath?: string;
  isUserDropIn?: boolean;
}

export interface StyleVaultSummary {
  id: string;
  name: string;
  tagline: string;
  polyBudgetRange: string;
  lightingTechnology: string;
  referenceCount: number;
}

export interface StyleVaultDocument {
  id: string;
  name: string;
  tagline: string;
  metadata: Record<string, unknown>;
  notes: Record<string, string>;
  lightingPreset: Record<string, unknown>;
  references: ReferenceImageEntry[];
}

export interface AtomicNoteMeta {
  id: string;
  title: string;
  category: string;
  tags: string[];
  summary: string;
  filePath: string;
}

export interface AtomicNote extends AtomicNoteMeta {
  content: string;
}

export type SubPartMotionType = "hinge" | "spin" | "slide" | "press" | "dial_needle";

export type LocalAxis = "X" | "Y" | "Z";

export type PivotPresetMode =
  | "bottom_center"
  | "center"
  | "top_center"
  | "back_bottom_hinge"
  | "back_top_hinge"
  | "left_hinge"
  | "right_hinge"
  | "custom_meters";

export interface ArticulatedSubPartSpec {
  objectName: string;
  motionType: SubPartMotionType;
  axis: LocalAxis;
  minRange: number;
  maxRange: number;
  defaultValue?: number;
  interactionLabel?: string;
}

export interface ArticulationCheckItem {
  objectName: string;
  motionType: SubPartMotionType;
  exists: boolean;
  isSeparateMesh: boolean;
  scaleApplied: boolean;
  originMeters: [number, number, number];
  distanceFromBoundsMeters: number;
  warnings: string[];
}

export interface PbrBakeResult {
  bakedAt: string;
  resolution: number;
  outputDir: string;
  objectsBaked: string[];
  maps: {
    baseColor: string;
    roughness: string;
    metallic: string;
    normal: string;
  };
}

export interface BlenderMeshDiagnostics {
  objectNames: string[];
  triangleCount: number;
  vertexCount: number;
  dimensionsMeters: [number, number, number];
  dimensionsStuds: [number, number, number];
  nonManifoldEdges: number;
  invertedNormalFaces: number;
  hasUvMap: boolean;
  hasBakedImageTextures?: boolean;
  materialCount: number;
  originOffsetMeters: [number, number, number];
  warnings: string[];
}

export interface RenderAngleArtifact {
  angle: "front" | "back" | "side_right" | "three_quarter" | "top" | "wireframe";
  filePath: string;
  relativeUrl: string;
}

export interface CritiqueWeakPoint {
  severity: "critical" | "major" | "minor";
  category:
    | "silhouette"
    | "proportions"
    | "topology"
    | "style_alignment"
    | "materials"
    | "scale_and_pivot"
    | "details";
  location: string;
  problem: string;
  exactBlenderFix: string;
}

export interface CritiquePassRecord {
  passNumber: number;
  timestamp: string;
  modelUsed: string;
  score: number;
  verdict: "needs_revision" | "approved";
  summary: string;
  weakPoints: CritiqueWeakPoint[];
  meshDiagnostics: BlenderMeshDiagnostics;
  renders: RenderAngleArtifact[];
  styleReferenceIdsUsed: string[];
  blendSnapshotPath?: string;
  regressedFromPass?: number;
  regressionReason?: string;
  autoRolledBackToPass?: number;
}

export interface TrackedAsset {
  id: string;
  name: string;
  description: string;
  tier: AssetTier;
  role: AssetRole;
  anchorId?: string;
  zoneId?: string;
  isModularKit?: boolean;
  styleId: string;
  blenderObjects: string[];
  articulatedSubParts?: ArticulatedSubPartSpec[];
  pbrBake?: PbrBakeResult;
  targetStudSize?: [number, number, number];
  status: AssetStatus;
  minPassesRequired: number;
  maxPassesAllowed: number;
  passes: CritiquePassRecord[];
  bestPassNumber?: number;
  bestBlendPath?: string;
  librarySourceId?: string;
  exportedFilePath?: string;
  robloxAssetId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryAssetEntry {
  id: string;
  name: string;
  styleId: string;
  role: AssetRole;
  tier: AssetTier;
  description: string;
  tags: string[];
  score: number;
  triangleCount: number;
  materialCount: number;
  dimensionsStuds: [number, number, number];
  articulatedSubParts?: ArticulatedSubPartSpec[];
  modelFilePath: string;
  blendFilePath?: string;
  previewImagePath?: string;
  createdAt: string;
  updatedAt: string;
}

export type CardinalWall = "north" | "south" | "east" | "west";

export type AnchorSurface =
  | "floor"
  | "wall_north"
  | "wall_south"
  | "wall_east"
  | "wall_west"
  | "ceiling"
  | "prop_mount";

export interface RoomOpeningSpec {
  wall: CardinalWall;
  widthStuds: number;
  heightStuds: number;
  offsetStuds?: number;
  sillHeightStuds?: number;
  kind: "doorway" | "window";
}

export type ZoneType =
  | "indoor_room"
  | "building"
  | "corridor"
  | "courtyard"
  | "outdoor_zone"
  | "street"
  | "plaza"
  | "rooftop"
  | "tunnel";

export type ZoneConnectionKind =
  | "doorway"
  | "corridor"
  | "road"
  | "path"
  | "bridge"
  | "stairs"
  | "ramp"
  | "portal";

export type TerrainBiomePreset =
  | "flat_grounds"
  | "rolling_hills"
  | "coastal_island"
  | "industrial_valley"
  | "canyon_basin"
  | "snowy_highlands";

export interface RoomSpec {
  id: string;
  name: string;
  zoneType?: ZoneType;
  centerStuds: [number, number, number];
  sizeStuds: [number, number, number];
  wallThicknessStuds?: number;
  carveTerrainPad?: boolean;
  padMaterial?: string;
  openings?: RoomOpeningSpec[];
  environmentAssets?: string[];
}

export interface ZoneConnectionSpec {
  id: string;
  fromRoomId: string;
  toRoomId: string;
  kind: ZoneConnectionKind;
  widthStuds?: number;
  waypointsStuds?: [number, number, number][];
  surfaceMaterial?: string;
  notes?: string;
}

export interface TerrainSpec {
  biome: TerrainBiomePreset;
  sizeStuds: [number, number];
  baseElevationStuds?: number;
  maxReliefStuds?: number;
  waterLevelStuds?: number;
  seed?: number;
  perimeterWallHeightStuds?: number;
}

export interface PerimeterSpec {
  kind: "natural_cliffs" | "fence_line" | "water_coastline" | "city_skyline" | "interior_walls";
  boundsStuds: [number, number];
  notes?: string;
}

export interface SpawnPointSpec {
  roomId: string;
  positionStuds: [number, number, number];
  lookAtStuds: [number, number, number];
}

export interface WorldAnchorSpec {
  id: string;
  roomId: string;
  surface: AnchorSurface;
  parentAnchorId?: string;
  positionStuds: [number, number, number];
  rotationDeg?: [number, number, number];
  expectedAssetName?: string;
  notes?: string;
}

export interface LayoutValidationIssue {
  severity: "error" | "warning";
  code: string;
  target: string;
  message: string;
}

export interface SpatialLayoutGraph {
  id: string;
  worldName: string;
  settingType: "indoor" | "outdoor" | "hybrid";
  mapScale?: "single_room" | "multi_room" | "full_map";
  styleId: string;
  rooms: RoomSpec[];
  connections?: ZoneConnectionSpec[];
  terrain?: TerrainSpec;
  perimeter?: PerimeterSpec;
  spawnPoint: SpawnPointSpec;
  anchors: WorldAnchorSpec[];
  validationIssues: LayoutValidationIssue[];
  createdAt: string;
  updatedAt: string;
}

export type SceneRenderAngle =
  | "player_eye"
  | "hero_three_quarter"
  | "top_floorplan"
  | "opposite_corner";

export interface SceneRenderArtifact {
  angle: SceneRenderAngle;
  filePath: string;
  relativeUrl: string;
}

export interface SceneWeakPoint {
  severity: "critical" | "major" | "minor";
  category:
    | "enclosure"
    | "sightline"
    | "scale_vs_avatar"
    | "grounding_and_anchors"
    | "dressing_density"
    | "lighting_and_mood"
    | "style_cohesion";
  location: string;
  problem: string;
  exactFix: string;
}

export interface SceneCritiquePassRecord {
  passNumber: number;
  layoutId: string;
  worldName: string;
  styleId: string;
  timestamp: string;
  modelUsed: string;
  score: number;
  verdict: "needs_revision" | "approved";
  summary: string;
  weakPoints: SceneWeakPoint[];
  renders: SceneRenderArtifact[];
  sceneStats: {
    meshObjectCount: number;
    totalTriangles: number;
    boundingBoxStuds: [number, number, number];
  };
  styleReferenceIdsUsed: string[];
}

export type GamePhaseId =
  | "layout"
  | "playable_slice"
  | "environment"
  | "hero_assets"
  | "dressing"
  | "scene_review"
  | "gameplay_and_qa";

export type GameBuildOrder = "playable-first" | "art-first";

export type GamePhaseStatus = "pending" | "in_progress" | "completed" | "skipped";

export interface GamePhaseSpec {
  id: GamePhaseId;
  title: string;
  goal: string;
  status: GamePhaseStatus;
  checklist: string[];
  notes?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface GamePlan {
  id: string;
  title: string;
  originalPrompt: string;
  refinedBlueprint: string;
  styleId: string;
  placeId: string;
  buildOrder?: GameBuildOrder;
  heroBatchSize?: number;
  currentPhaseId: GamePhaseId | "done";
  phases: GamePhaseSpec[];
  createdAt: string;
  updatedAt: string;
}

export interface StudioCommand {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface StudioCommandResult {
  commandId: string;
  ok: boolean;
  data?: unknown;
  error?: string;
  completedAt: number;
}

export interface PromptDispatchRecord {
  id: string;
  placeId: string;
  mode: "accepted_refined" | "original_unmodified";
  promptSent: string;
  originalPrompt: string;
  runnerProfile: RunnerProfile;
  sessionId?: string;
  status: "queued" | "running" | "completed" | "failed";
  output?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaceSessionState {
  placeId: string;
  placeName: string;
  activeStyleId: string;
  claudeSessionId?: string;
  antigravitySessionId?: string;
  anthropicMessages: Array<{ role: "user" | "assistant"; content: string }>;
  updatedAt: string;
}
