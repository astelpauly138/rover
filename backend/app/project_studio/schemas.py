"""Pydantic schemas mirroring src/types/project-studio.ts.

These are the server's source of truth for what shape `wizard_data` and
`document_type` may take. Endpoints validate every payload at the boundary
before any LLM prompt is built, which:

- Rejects garbage types (e.g. ioCount="banana") with 422 before tokens are
  spent on a nonsense generation.
- Caps the length of free-text fields (projectDescription, etc.) so a single
  request cannot smuggle a multi-page prompt-injection payload into Claude.
- Silently drops unknown fields (extra="ignore") so an attacker cannot inject
  fields like `__systemPrompt` and have them flow into a prompt template; the
  same setting also keeps backwards compatibility with older Supabase rows
  that may contain renamed/removed fields.

Internal helpers (prompts.py, unlock_logic.py) still consume a plain dict, so
endpoints call `.model_dump()` after validation rather than refactor those.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# ---------------------------------------------------------------------------
# Closed-set string enums — every value comes verbatim from the matching TS
# union in src/types/project-studio.ts. Adding "" as an option for fields the
# wizard may leave blank during a draft.
# ---------------------------------------------------------------------------

ProjectType = Literal[
    "", "new_installation", "upgrade_retrofit", "migration",
    "expansion", "feasibility_study", "maintenance_support",
]

ProjectScope = Literal[
    "plc_programming", "scada_hmi", "electrical_design",
    "instrumentation", "network_comms", "safety_sis",
    "drive_systems", "mcc_panel", "field_wiring", "commissioning_only",
]

Industry = Literal[
    "", "oil_gas", "water_wastewater", "power_energy", "food_beverage",
    "pharmaceutical", "chemical", "building_automation", "manufacturing",
    "mining", "marine", "entertainment", "other",
]

ProjectPhase = Literal[
    "", "concept_feed", "detailed_design", "procurement",
    "installation", "commissioning", "handover_asbuilt",
]

EstimatedValue = Literal["", "lt_50k", "50k_250k", "250k_1m", "1m_5m", "gt_5m"]

PLCPlatform = Literal[
    "siemens_tia", "rockwell_studio5000", "schneider_ecostruxure",
    "abb_automation_builder", "mitsubishi_gx_works", "omron_sysmac",
    "beckhoff_twincat", "codesys", "other",
]

SCADAPlatform = Literal[
    "siemens_wincc", "wonderware_aveva", "factorytalk_view", "ignition",
    "citect", "pcvue", "aveva_system_platform", "other", "none",
]

Protocol = Literal[
    "profibus", "profinet", "ethernet_ip", "ethercat", "modbus_rtu",
    "modbus_tcp", "opc_ua", "mqtt", "iec_61850", "other",
]

FieldInstrumentType = Literal[
    "pressure_transmitters", "temperature_sensors", "flow_meters",
    "level_transmitters", "valve_positioners", "actuators",
    "vfds_drives", "analyzers", "switches", "other",
]

IOCountRange = Literal[
    "", "lt_50", "50_200", "200_500", "500_1000", "1000_2000", "gt_2000",
]

PowerVoltage = Literal[
    "", "24vdc", "110vac", "220vac", "415vac_3phase", "mixed",
]

SafetyClassification = Literal["", "standard", "sis_sil", "both"]

SILTarget = Literal["", "sil1", "sil2", "sil3"]

SafetyStandard = Literal[
    "iec_61511", "iec_61508", "iso_13849", "en_62061", "other",
]

HazardousZone = Literal[
    "zone_0", "zone_1", "zone_2", "zone_20", "zone_21", "zone_22",
    "class_i_div_1", "class_i_div_2", "nec_cec",
]

OperatingMode = Literal[
    "auto", "manual", "semi_auto", "remote",
    "local", "maintenance", "safe_state",
]

ControlMode = Literal["", "remote", "local"]

AlarmStandard = Literal["", "eemua_191", "isa_18_2", "site_specific"]

HazopStatus = Literal["", "already_done", "to_be_done", "not_required"]

TrainingType = Literal["operator", "maintenance", "plc_scada_advanced"]

DocStandard = Literal[
    "iec_61131_3", "iec_62443", "iso_9001", "client_specific",
]

DrawingStandard = Literal[
    "", "iec_iso", "ansi_ieee", "bs", "client_specific", "not_applicable",
]

DeliverableFormat = Literal[
    "pdf", "docx", "xlsx", "dwg", "vsdx", "native_plc",
]

Language = Literal["", "english", "arabic", "french", "german", "other"]

UnitSystem = Literal["", "si_metric", "imperial", "mixed"]

RevisionSystem = Literal["", "manual", "git", "sharepoint", "client_system"]

IOSignalType = Literal["", "AI", "AO", "DI", "DO", "COMM"]

OutputDocumentType = Literal[
    "BOQ", "CONTROL_PHILOSOPHY", "SYSTEM_ARCHITECTURE", "SLD",
    "FLOWCHARTS", "IO_LIST", "WIRING_SCHEMATICS", "SDS",
    "PID_CHECKLIST", "INSTRUMENT_INDEX", "CABLE_SCHEDULE",
    "NETWORK_ARCHITECTURE", "ALARM_EVENT_LIST", "RISK_ASSESSMENT",
    "FAT_DOCUMENT", "SAT_CHECKLIST", "OM_MANUAL", "FSRS",
    "CYBERSECURITY_ASSESSMENT", "TRAINING_MATERIALS",
]

# ---------------------------------------------------------------------------
# Nested objects
# ---------------------------------------------------------------------------


class FieldInstrumentRow(BaseModel):
    """One row in the Step 3 field instrument list."""
    model_config = ConfigDict(extra="ignore")

    id: str = Field(default="", max_length=200)
    modelNumber: str = Field(default="", max_length=300)
    brand: str = Field(default="", max_length=200)
    ioType: IOSignalType = ""
    rating: str = Field(default="", max_length=100)
    comm: str = Field(default="", max_length=100)
    quantity: int = Field(default=1, ge=0, le=100_000)
    # Legacy fields kept readable but never used by prompts.
    device: str | None = Field(default=None, max_length=300)
    deviceType: str | None = Field(default=None, max_length=200)


class ProjectReferenceFile(BaseModel):
    """Reference document attached in Step 1. `contentText` is fed into the
    analyzer prompt for text-extracted files (DOCX/XLSX/TXT/etc.). PDFs and
    images instead arrive as `base64Data` and are forwarded to Claude as
    native document/image content blocks so the model can read diagrams,
    scanned content, and full visual context."""
    model_config = ConfigDict(extra="ignore")

    id: str = Field(default="", max_length=200)
    name: str = Field(default="", max_length=500)
    mimeType: str = Field(default="", max_length=200)
    size: int = Field(default=0, ge=0, le=100_000_000)  # 100 MB ceiling
    contentText: str = Field(default="", max_length=200_000)
    # base64 of the raw file bytes. ~33% larger than the binary; a 20 MB PDF
    # ~= 27 MB base64. The combined-request ceiling is enforced at the
    # endpoint to avoid runaway prompt sizes.
    base64Data: str = Field(default="", max_length=40_000_000)
    addedAt: str = Field(default="", max_length=50)


# ---------------------------------------------------------------------------
# Main wizard schema
# ---------------------------------------------------------------------------


class ProjectWizardData(BaseModel):
    """Authoritative server-side shape for `wizard_data`. The frontend types
    in src/types/project-studio.ts are the source of truth for the field set;
    this mirror exists so the backend can reject malformed or oversized
    payloads before they reach the prompt builder.

    Notes:
    - extra="ignore" silently drops unknown keys. Trade-off: catches typos
      and injection field names without breaking older draft rows in Supabase
      that may contain renamed/removed fields.
    - Every string field has a max_length. A single attacker request cannot
      smuggle a multi-page prompt-injection payload into Claude.
    - Boolean fields are `bool | None` because the wizard distinguishes
      "answered No" (False) from "not yet answered" (None) — the unlock rules
      depend on that distinction.
    """
    model_config = ConfigDict(extra="ignore")

    # ── Step 1 — Project Identity ──────────────────────────────────────────
    projectName: str = Field(default="", max_length=300)
    referenceTag: str = Field(default="", max_length=120)
    clientName: str = Field(default="", max_length=300)
    companyName: str = Field(default="", max_length=300)
    projectCity: str = Field(default="", max_length=200)
    projectCountry: str = Field(default="", max_length=200)
    projectDescription: str = Field(default="", max_length=20_000)
    projectDocuments: list[ProjectReferenceFile] = Field(
        default_factory=list, max_length=20,
    )

    # ── Step 2 — Type & Scope ──────────────────────────────────────────────
    projectType: ProjectType = ""
    projectScope: list[ProjectScope] = Field(default_factory=list, max_length=20)
    industry: Industry = ""
    projectPhase: ProjectPhase = ""
    estimatedValue: EstimatedValue = ""

    # ── Step 3 — System & Technology ───────────────────────────────────────
    plcPlatforms: list[PLCPlatform] = Field(default_factory=list, max_length=10)
    scadaPlatforms: list[SCADAPlatform] = Field(default_factory=list, max_length=10)
    communicationProtocols: list[Protocol] = Field(default_factory=list, max_length=15)
    fieldInstrumentTypes: list[FieldInstrumentType] = Field(default_factory=list, max_length=15)
    fieldInstrumentList: list[FieldInstrumentRow] = Field(default_factory=list, max_length=500)
    ioCount: IOCountRange = ""
    powerVoltage: PowerVoltage = ""
    controlPanelRequired: bool | None = None
    # Frontend sends "" for empty or a number. Accept both with int taking
    # priority; anything else fails validation.
    numberOfPanels: int | Literal[""] = ""

    # ── Step 4 — Safety & Hazardous ────────────────────────────────────────
    safetyClassification: SafetyClassification = ""
    silTarget: SILTarget = ""
    safetyStandards: list[SafetyStandard] = Field(default_factory=list, max_length=10)
    hazardousAreaPresent: bool | None = None
    hazardousZonesField: list[HazardousZone] = Field(default_factory=list, max_length=10)
    hazardousZonesControl: list[HazardousZone] = Field(default_factory=list, max_length=10)
    isBarrierAvailable: bool | None = None
    # Legacy unified hazardous classification — kept for backwards compat.
    hazardousAreaClassification: list[HazardousZone] = Field(default_factory=list, max_length=10)
    atexRequired: bool | None = None
    esdRequired: bool | None = None

    # ── Step 5 — Process & Operations ──────────────────────────────────────
    operatingModes: list[OperatingMode] = Field(default_factory=list, max_length=10)
    controlMode: ControlMode = ""
    interlocksRequired: bool | None = None
    interlocksDescription: str = Field(default="", max_length=5_000)
    alarmManagement: bool | None = None
    alarmStandard: AlarmStandard = ""
    smsAlarms: bool | None = None
    warningsEnabled: bool | None = None
    trendsHistorian: bool | None = None
    energyManagement: bool | None = None
    regulatoryControl: bool | None = None

    # ── Step 2 conditional — Retrofit / Maintenance ───────────────────────
    existingSystemDescription: str = Field(default="", max_length=10_000)
    requiredChangesScope: str = Field(default="", max_length=10_000)

    # ── Step 6 — Testing & Commissioning ───────────────────────────────────
    fatRequired: bool | None = None
    fatLocation: str = Field(default="", max_length=300)
    satRequired: bool | None = None
    loopChecks: bool | None = None
    commissioningAssistance: bool | None = None
    commissioningChecklistRequired: bool | None = None
    performanceTesting: bool | None = None
    thirdPartyWitness: bool | None = None
    hazopStatus: HazopStatus = ""
    methodOfStatementRequired: bool | None = None
    riskAssessmentRequired: bool | None = None
    omManualRequired: bool | None = None
    trainingRequired: bool | None = None
    trainingTypes: list[TrainingType] = Field(default_factory=list, max_length=10)

    # ── Step 7 — Deliverables & Standards ──────────────────────────────────
    documentationStandards: list[DocStandard] = Field(default_factory=list, max_length=10)
    drawingStandard: DrawingStandard = ""
    deliverableFormats: list[DeliverableFormat] = Field(default_factory=list, max_length=10)
    language: Language = ""
    units: UnitSystem = ""
    revisionControl: RevisionSystem = ""
    targetCompletionDate: str = Field(default="", max_length=50)
    specialRequirements: str = Field(default="", max_length=10_000)
