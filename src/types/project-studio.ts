// ============================================================
// PROJECT STUDIO — TypeScript Types & Interfaces
// ============================================================

// --- Step 1: Project Identity ---
export type ProjectType =
  | 'new_installation'
  | 'upgrade_retrofit'
  | 'migration'
  | 'expansion'
  | 'feasibility_study'
  | 'maintenance_support';

// --- Step 2: Project Type & Scope ---
export type ProjectScope =
  | 'plc_programming'
  | 'scada_hmi'
  | 'electrical_design'
  | 'instrumentation'
  | 'network_comms'
  | 'safety_sis'
  | 'drive_systems'
  | 'mcc_panel'
  | 'field_wiring'
  | 'commissioning_only';

export type Industry =
  | 'oil_gas'
  | 'water_wastewater'
  | 'power_energy'
  | 'food_beverage'
  | 'pharmaceutical'
  | 'chemical'
  | 'building_automation'
  | 'manufacturing'
  | 'mining'
  | 'marine'
  | 'entertainment'
  | 'other';

export type ProjectPhase =
  | 'concept_feed'
  | 'detailed_design'
  | 'procurement'
  | 'installation'
  | 'commissioning'
  | 'handover_asbuilt';

export type EstimatedValue =
  | 'lt_50k'
  | '50k_250k'
  | '250k_1m'
  | '1m_5m'
  | 'gt_5m';

// --- Step 3: System & Technology ---
export type PLCPlatform =
  | 'siemens_tia'
  | 'rockwell_studio5000'
  | 'schneider_ecostruxure'
  | 'abb_automation_builder'
  | 'mitsubishi_gx_works'
  | 'omron_sysmac'
  | 'beckhoff_twincat'
  | 'codesys'
  | 'other';

export type SCADAPlatform =
  | 'siemens_wincc'
  | 'wonderware_aveva'
  | 'factorytalk_view'
  | 'ignition'
  | 'citect'
  | 'pcvue'
  | 'aveva_system_platform'
  | 'other'
  | 'none';

export type Protocol =
  | 'profibus'
  | 'profinet'
  | 'ethernet_ip'
  | 'ethercat'
  | 'modbus_rtu'
  | 'modbus_tcp'
  | 'opc_ua'
  | 'mqtt'
  | 'iec_61850'
  | 'other';

export type FieldInstrumentType =
  | 'pressure_transmitters'
  | 'temperature_sensors'
  | 'flow_meters'
  | 'level_transmitters'
  | 'valve_positioners'
  | 'actuators'
  | 'vfds_drives'
  | 'analyzers'
  | 'switches'
  | 'other';

export type IOCountRange =
  | 'lt_50'
  | '50_200'
  | '200_500'
  | '500_1000'
  | '1000_2000'
  | 'gt_2000';

export type PowerVoltage =
  | '24vdc'
  | '110vac'
  | '220vac'
  | '415vac_3phase'
  | 'mixed';

// --- Step 4: Safety & Hazardous ---
export type SafetyClassification =
  | 'standard'
  | 'sis_sil'
  | 'both';

export type SILTarget = 'sil1' | 'sil2' | 'sil3';

export type SafetyStandard =
  | 'iec_61511'
  | 'iec_61508'
  | 'iso_13849'
  | 'en_62061'
  | 'other';

export type HazardousZone =
  | 'zone_0'
  | 'zone_1'
  | 'zone_2'
  | 'zone_20'
  | 'zone_21'
  | 'zone_22'
  | 'class_i_div_1'
  | 'class_i_div_2'
  | 'nec_cec';

// --- Step 5: Process & Operations ---
export type OperatingMode =
  | 'auto'
  | 'manual'
  | 'semi_auto'
  | 'remote'
  | 'local'
  | 'maintenance'
  | 'safe_state';

export type AlarmStandard = 'eemua_191' | 'isa_18_2' | 'site_specific';

export type ProcessType = 'batch' | 'continuous' | 'semi_batch';

// --- Step 6: Testing & Commissioning ---
export type HazopStatus = 'already_done' | 'to_be_done' | 'not_required';

export type TrainingType =
  | 'operator'
  | 'maintenance'
  | 'plc_scada_advanced';

// --- Step 7: Deliverables & Standards ---
export type DocStandard =
  | 'iec_61131_3'
  | 'iec_62443'
  | 'iso_9001'
  | 'client_specific';

export type DrawingStandard =
  | 'iec_iso'
  | 'ansi_ieee'
  | 'bs'
  | 'client_specific'
  | 'not_applicable';

export type DeliverableFormat =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'dwg'
  | 'vsdx'
  | 'native_plc';

export type Language = 'english' | 'arabic' | 'french' | 'german' | 'other';

export type UnitSystem = 'si_metric' | 'imperial' | 'mixed';

export type RevisionSystem =
  | 'manual'
  | 'git'
  | 'sharepoint'
  | 'client_system';

// ============================================================
// FIELD INSTRUMENT ROW — detailed device line item used in
// Step 3. Extracted from uploaded documents by the AI when
// possible, fully editable by the user thereafter.
// ============================================================
export type IOSignalType =
  | 'AI'   // Analog Input
  | 'AO'   // Analog Output
  | 'DI'   // Digital Input
  | 'DO'   // Digital Output
  | 'COMM' // Communication only (e.g. HART, Profibus)
  | '';

export interface FieldInstrumentRow {
  /** Stable unique row id */
  id           : string;
  /** Manufacturer model number / part number e.g. "SITRANS P310" */
  modelNumber  : string;
  /** Brand / manufacturer e.g. "Siemens" */
  brand        : string;
  /** I/O signal type — picked from a dropdown */
  ioType       : IOSignalType;
  /** Voltage or current rating — picked from a dropdown */
  rating       : string;
  /** Communication protocol — picked from a dropdown */
  comm         : string;
  /** Quantity */
  quantity     : number;

  // ── Legacy fields (kept for stored projects) ──────────────────
  /** @deprecated use modelNumber */
  device?      : string;
  /** @deprecated use brand */
  deviceType?  : string;
}

// ============================================================
// PROJECT REFERENCE FILES — uploaded by the user in Step 1
// to give the AI more context when generating documents
// ============================================================
export interface ProjectReferenceFile {
  /** Stable unique ID */
  id          : string;
  /** Original file name (with extension) */
  name        : string;
  /** MIME type as reported by the browser */
  mimeType    : string;
  /** File size in bytes */
  size        : number;
  /** Extracted plain-text content. Empty for files sent as native binary
   *  (PDFs, images) — those go to Claude as document/image content blocks
   *  via base64Data instead. */
  contentText : string;
  /** Raw base64-encoded bytes for files sent to Claude natively (PDFs and
   *  images). Lets Claude read text + diagrams + images in PDFs and see
   *  uploaded image drawings. Empty for files processed via text extraction. */
  base64Data ?: string;
  /** ISO timestamp of when the file was added */
  addedAt     : string;
}

// ============================================================
// WIZARD DATA — full project data structure
// ============================================================
export interface ProjectWizardData {
  // Step 1
  projectName: string;
  referenceTag: string;
  clientName: string;
  companyName: string;
  projectCity: string;
  projectCountry: string;
  projectDescription: string;
  /** Optional supporting documents uploaded by the user (RFP, specs, drawings, etc.) */
  projectDocuments: ProjectReferenceFile[];

  // Step 2
  projectType: ProjectType | '';
  projectScope: ProjectScope[];
  industry: Industry | '';
  projectPhase: ProjectPhase | '';
  estimatedValue: EstimatedValue | '';

  // Step 3
  plcPlatforms: PLCPlatform[];
  scadaPlatforms: SCADAPlatform[];
  communicationProtocols: Protocol[];
  fieldInstrumentTypes: FieldInstrumentType[];
  /** Detailed device list — populated by AI from uploaded docs, editable by user */
  fieldInstrumentList: FieldInstrumentRow[];
  ioCount: IOCountRange | '';
  powerVoltage: PowerVoltage | '';
  controlPanelRequired: boolean | null;
  numberOfPanels: number | '';

  // Step 4
  safetyClassification: SafetyClassification | '';
  silTarget: SILTarget | '';
  safetyStandards: SafetyStandard[];
  hazardousAreaPresent: boolean | null;
  /** Hazardous zones for field devices (sensors / actuators in the field) */
  hazardousZonesField: HazardousZone[];
  /** Hazardous zones for the control panel / control system location */
  hazardousZonesControl: HazardousZone[];
  /** Whether intrinsic-safety barriers are available (if false, system uses IS terminals) */
  isBarrierAvailable: boolean | null;
  /** Legacy unified hazardous classification — kept for backwards compatibility */
  hazardousAreaClassification: HazardousZone[];
  atexRequired: boolean | null;
  esdRequired: boolean | null;

  // Step 5 — Operational requirements
  operatingModes: OperatingMode[];
  /** Single-select control mode: remote vs local */
  controlMode: 'remote' | 'local' | '';
  interlocksRequired: boolean | null;
  interlocksDescription: string;
  alarmManagement: boolean | null;
  alarmStandard: AlarmStandard | '';
  smsAlarms: boolean | null;
  warningsEnabled: boolean | null;
  trendsHistorian: boolean | null;
  energyManagement: boolean | null;
  regulatoryControl: boolean | null;

  // Step 2 conditional — Retrofit / Maintenance
  existingSystemDescription: string;
  requiredChangesScope: string;

  // Step 6
  fatRequired: boolean | null;
  fatLocation: string;
  satRequired: boolean | null;
  loopChecks: boolean | null;
  commissioningAssistance: boolean | null;        // legacy — replaced by commissioningChecklistRequired
  /** Commissioning checklist as reference for end-user/consultant during handover */
  commissioningChecklistRequired: boolean | null;
  performanceTesting: boolean | null;
  thirdPartyWitness: boolean | null;              // legacy — kept for backwards compatibility
  hazopStatus: HazopStatus | '';                  // legacy — replaced by the two split fields below
  /** Method of Statement document required */
  methodOfStatementRequired: boolean | null;
  /** Risk Assessment document required */
  riskAssessmentRequired: boolean | null;
  omManualRequired: boolean | null;
  trainingRequired: boolean | null;
  trainingTypes: TrainingType[];

  // Step 7
  documentationStandards: DocStandard[];
  drawingStandard: DrawingStandard | '';
  deliverableFormats: DeliverableFormat[];
  language: Language | '';
  units: UnitSystem | '';
  revisionControl: RevisionSystem | '';
  targetCompletionDate: string;
  specialRequirements: string;
}

export const defaultWizardData: ProjectWizardData = {
  projectName: '',
  referenceTag: '',
  clientName: '',
  companyName: '',
  projectCity: '',
  projectCountry: '',
  projectDescription: '',
  projectDocuments: [],
  projectType: '',
  projectScope: [],
  industry: '',
  projectPhase: '',
  estimatedValue: '',
  plcPlatforms: [],
  scadaPlatforms: [],
  communicationProtocols: [],
  fieldInstrumentTypes: [],
  fieldInstrumentList: [],
  ioCount: '',
  powerVoltage: '',
  controlPanelRequired: null,
  numberOfPanels: '',
  safetyClassification: '',
  silTarget: '',
  safetyStandards: [],
  hazardousAreaPresent: null,
  hazardousZonesField: [],
  hazardousZonesControl: [],
  isBarrierAvailable: null,
  hazardousAreaClassification: [],
  atexRequired: null,
  esdRequired: null,
  operatingModes: [],
  controlMode: '',
  interlocksRequired: null,
  interlocksDescription: '',
  alarmManagement: null,
  alarmStandard: '',
  smsAlarms: null,
  warningsEnabled: null,
  trendsHistorian: null,
  energyManagement: null,
  regulatoryControl: null,
  existingSystemDescription: '',
  requiredChangesScope: '',
  fatRequired: null,
  fatLocation: '',
  satRequired: null,
  loopChecks: null,
  commissioningAssistance: null,
  commissioningChecklistRequired: null,
  performanceTesting: null,
  thirdPartyWitness: null,
  hazopStatus: '',
  methodOfStatementRequired: null,
  riskAssessmentRequired: null,
  omManualRequired: null,
  trainingRequired: null,
  trainingTypes: [],
  documentationStandards: [],
  drawingStandard: '',
  deliverableFormats: [],
  language: '',
  units: '',
  revisionControl: '',
  targetCompletionDate: '',
  specialRequirements: '',
};

// ============================================================
// OUTPUT DOCUMENTS
// ============================================================
export type OutputDocumentType =
  | 'BOQ'
  | 'CONTROL_PHILOSOPHY'
  | 'SYSTEM_ARCHITECTURE'
  | 'SLD'
  | 'FLOWCHARTS'
  | 'IO_LIST'
  | 'WIRING_SCHEMATICS'
  | 'SDS'
  | 'PID_CHECKLIST'
  | 'INSTRUMENT_INDEX'
  | 'CABLE_SCHEDULE'
  | 'NETWORK_ARCHITECTURE'
  | 'ALARM_EVENT_LIST'
  | 'RISK_ASSESSMENT'
  | 'FAT_DOCUMENT'
  | 'SAT_CHECKLIST'
  | 'OM_MANUAL'
  | 'FSRS'
  | 'CYBERSECURITY_ASSESSMENT'
  | 'TRAINING_MATERIALS';

export interface OutputDocument {
  id: OutputDocumentType;
  name: string;
  description: string;
  estimatedTime: string;
  icon: string;
  unlocked: boolean;
  missingFields: string[];
}

// ============================================================
// PROJECT (stored in DB / local state)
// ============================================================
export type ProjectStatus = 'draft' | 'in_progress' | 'complete';

export interface Project {
  id: string;
  userId?: string;
  name: string;
  referenceTag?: string;
  clientName: string;
  companyName: string;
  location: string;
  description: string;
  status: ProjectStatus;
  wizardData: Partial<ProjectWizardData>;
  unlockedOutputs: OutputDocumentType[];
  selectedOutputs: OutputDocumentType[];
  generatedCount: number;
  totalUnlocked: number;
  createdAt: string;
  updatedAt: string;
  /** Tracks individual wizard field changes since last full generation.
   *  Key = ProjectWizardData field name, value = ISO timestamp of last change. */
  wizardDataChanges?: Record<string, string>;
}

export interface ProjectDocument {
  id: string;
  projectId: string;
  documentType: OutputDocumentType;
  title: string;
  content: string;
  status: 'pending' | 'generating' | 'complete' | 'error';
  version: number;
  generatedAt?: string;
  createdAt: string;
  /** project.updatedAt captured at generation time — used to detect stale docs */
  projectSnapshotAt?: string;
  /** Tokens reported by the LLM provider (Anthropic). Optional for older docs. */
  inputTokens?: number;
  outputTokens?: number;
  cacheCreationInputTokens?: number;
  cacheReadInputTokens?: number;
  totalTokens?: number;
  /** Which model produced this document, if known. */
  model?: string;
}

// ============================================================
// WIZARD STATE
// ============================================================
export interface WizardState {
  currentStep: number;
  totalSteps: 8;
  completedSteps: number[];
  projectData: ProjectWizardData;
  isSubmitting: boolean;
  draftProjectId: string | null;
}

export const WIZARD_STEPS = [
  { id: 1, label: 'Project Identity', icon: 'FileText' },
  { id: 2, label: 'Type & Scope', icon: 'Layers' },
  { id: 3, label: 'System & Technology', icon: 'Cpu' },
  { id: 4, label: 'Safety & Hazardous', icon: 'ShieldAlert' },
  { id: 5, label: 'Process & Operations', icon: 'Activity' },
  { id: 6, label: 'Testing & Commissioning', icon: 'ClipboardCheck' },
  { id: 7, label: 'Deliverables & Standards', icon: 'FileOutput' },
  { id: 8, label: 'Review & Confirm', icon: 'CheckCircle2' },
] as const;
