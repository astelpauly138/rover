"""Project Studio — server-side unlock evaluation.

Authoritative port of src/lib/project-studio/unlockLogic.ts. The frontend may
also display unlock state for UX, but the backend re-evaluates and refuses
generation of any document_type that is not unlocked for the submitted
wizard_data (see router.document_generate).
"""

from __future__ import annotations

from typing import Any, Callable

DOCUMENT_META: list[dict[str, str]] = [
    {"id": "BOQ", "name": "Bill of Quantities (BOQ)",
     "description": "Itemised equipment, materials and labour list per UAE FIDIC standards",
     "estimatedTime": "2-3 min", "icon": "ClipboardList"},
    {"id": "CONTROL_PHILOSOPHY", "name": "Control Philosophy Document (CPD)",
     "description": "System control strategy, operating modes, sequences and interlocks",
     "estimatedTime": "4-6 min", "icon": "BookOpen"},
    {"id": "SYSTEM_ARCHITECTURE", "name": "System Architecture Document (SAD)",
     "description": "Hardware topology, network layout and system integration overview",
     "estimatedTime": "3-4 min", "icon": "Network"},
    {"id": "SLD", "name": "Single Line Diagram (SLD) Description",
     "description": "Power distribution, voltage levels and protection philosophy narrative",
     "estimatedTime": "2-4 min", "icon": "Zap"},
    {"id": "FLOWCHARTS", "name": "Cause & Effect / Logic Diagram",
     "description": "Process logic, cause & effect matrix and operational flowcharts",
     "estimatedTime": "3-5 min", "icon": "GitBranch"},
    {"id": "IO_LIST", "name": "Instrument & I/O List",
     "description": "Complete tag register with I/O assignments, signal types and ranges",
     "estimatedTime": "3-4 min", "icon": "Table"},
    {"id": "WIRING_SCHEMATICS", "name": "Wiring Diagrams & Termination Schedule",
     "description": "Panel wiring, cable termination details and routing philosophy",
     "estimatedTime": "3-5 min", "icon": "Cable"},
    {"id": "SDS", "name": "Functional Design Specification (FDS)",
     "description": "PLC/SCADA software architecture, function blocks and programming standard",
     "estimatedTime": "5-7 min", "icon": "Code2"},
    {"id": "PID_CHECKLIST", "name": "P&ID Review Checklist",
     "description": "Structured P&ID verification against project scope and standards",
     "estimatedTime": "2-3 min", "icon": "CheckSquare"},
    {"id": "INSTRUMENT_INDEX", "name": "Instrument Index (II)",
     "description": "Full instrument register with specifications, range and location data",
     "estimatedTime": "3-4 min", "icon": "Gauge"},
    {"id": "CABLE_SCHEDULE", "name": "Cable Schedule & Routing",
     "description": "Cable list, drum schedule, routing and tray allocation",
     "estimatedTime": "3-4 min", "icon": "Plug"},
    {"id": "NETWORK_ARCHITECTURE", "name": "Network Architecture Diagram (NAD)",
     "description": "Communication topology, protocols, IP addressing and cybersecurity zones",
     "estimatedTime": "3-4 min", "icon": "Server"},
    {"id": "ALARM_EVENT_LIST", "name": "Alarm Management Philosophy & Register",
     "description": "Alarm rationalisation, priority matrix and alarm tag register",
     "estimatedTime": "3-5 min", "icon": "BellRing"},
    {"id": "RISK_ASSESSMENT", "name": "Risk Assessment & HAZOP Study",
     "description": "Hazard identification, risk matrix and HAZOP worksheet per IEC 61511",
     "estimatedTime": "4-6 min", "icon": "ShieldAlert"},
    {"id": "FAT_DOCUMENT", "name": "Factory Acceptance Test (FAT) Procedure",
     "description": "FAT protocol, test sheets and acceptance criteria",
     "estimatedTime": "4-6 min", "icon": "FlaskConical"},
    {"id": "SAT_CHECKLIST", "name": "Site Acceptance Test (SAT) & Commissioning Procedure",
     "description": "SAT/commissioning checklist, loop check sheets and handover protocol",
     "estimatedTime": "3-5 min", "icon": "ClipboardCheck"},
    {"id": "OM_MANUAL", "name": "Operation & Maintenance Manual (O&M)",
     "description": "Operating procedures, maintenance schedules and troubleshooting guide",
     "estimatedTime": "6-9 min", "icon": "BookMarked"},
    {"id": "FSRS", "name": "Functional Safety Requirements Specification (FSRS)",
     "description": "SIL verification, safety function register and safety lifecycle documentation",
     "estimatedTime": "5-7 min", "icon": "ShieldCheck"},
    {"id": "CYBERSECURITY_ASSESSMENT", "name": "Cybersecurity Assessment Report (IEC 62443)",
     "description": "Network segmentation, risk assessment and security countermeasures",
     "estimatedTime": "4-6 min", "icon": "Lock"},
    {"id": "TRAINING_MATERIALS", "name": "Training & Competency Plan",
     "description": "Operator and maintenance training syllabus, materials and assessment",
     "estimatedTime": "4-6 min", "icon": "GraduationCap"},
]


# Helpers that mirror the JS truthy/null semantics used in the TS evaluators.
# `_set` = "has a non-empty string value" (None and "" both falsy).
# `_list` = "is a non-empty list".
# Boolean fields use explicit `is True` / `is None` checks because the TS code
# distinguishes between `null` (unanswered) and `false` (answered no).

def _set(p: dict[str, Any], key: str) -> bool:
    v = p.get(key)
    return bool(v) and v != ""


def _list(p: dict[str, Any], key: str) -> bool:
    v = p.get(key)
    return isinstance(v, list) and len(v) > 0


def _list_includes(p: dict[str, Any], key: str, item: str) -> bool:
    v = p.get(key)
    return isinstance(v, list) and item in v


def _desc_len(p: dict[str, Any]) -> int:
    v = p.get("projectDescription") or ""
    return len(v) if isinstance(v, str) else 0


def eval_boq(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _set(p, "projectType"):
        missing.append("Project Type")
    if not _list(p, "projectScope"):
        missing.append("Project Scope (at least one)")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    if p.get("controlPanelRequired") is None:
        missing.append("Control Panel Required (Yes/No)")
    return missing


def eval_control_philosophy(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _list(p, "operatingModes"):
        missing.append("Operating Modes (at least one)")
    if not _list(p, "plcPlatforms"):
        missing.append("PLC Platform (at least one)")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    return missing


def eval_system_architecture(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _list(p, "plcPlatforms"):
        missing.append("PLC Platform (at least one)")
    if not _list(p, "scadaPlatforms"):
        missing.append("SCADA/HMI Platform (at least one)")
    if not _list(p, "communicationProtocols"):
        missing.append("Communication Protocols (at least one)")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    return missing


def eval_sld(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _set(p, "powerVoltage"):
        missing.append("Power Voltage")
    if p.get("controlPanelRequired") is not True:
        missing.append("Control Panel Required (must be Yes)")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    if not _set(p, "industry"):
        missing.append("Industry")
    return missing


def eval_flowcharts(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _list(p, "operatingModes"):
        missing.append("Operating Modes (at least one)")
    if p.get("interlocksRequired") is None:
        missing.append("Interlocks Required (Yes/No)")
    return missing


def eval_io_list(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    if not _list(p, "fieldInstrumentTypes"):
        missing.append("Field Instrument Types (at least one)")
    if not _list(p, "plcPlatforms"):
        missing.append("PLC Platform (at least one)")
    return missing


def eval_wiring_schematics(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("controlPanelRequired") is not True:
        missing.append("Control Panel Required (must be Yes)")
    if not _set(p, "powerVoltage"):
        missing.append("Power Voltage")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    if not _list(p, "fieldInstrumentTypes"):
        missing.append("Field Instrument Types (at least one)")
    return missing


def eval_sds(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _list(p, "plcPlatforms"):
        missing.append("PLC Platform (at least one)")
    if _desc_len(p) < 50:
        missing.append("Project Description (min 50 characters)")
    if not _list(p, "operatingModes"):
        missing.append("Operating Modes (at least one)")
    return missing


def eval_pid_checklist(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if _desc_len(p) < 50:
        missing.append("Project Description (min 50 characters)")
    if not _list(p, "fieldInstrumentTypes"):
        missing.append("Field Instrument Types (at least one)")
    if not _set(p, "industry"):
        missing.append("Industry")
    return missing


def eval_instrument_index(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _list(p, "fieldInstrumentTypes"):
        missing.append("Field Instrument Types (at least one)")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    if _desc_len(p) < 50:
        missing.append("Project Description (min 50 characters)")
    return missing


def eval_cable_schedule(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("controlPanelRequired") is not True:
        missing.append("Control Panel Required (must be Yes)")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    if not _list(p, "fieldInstrumentTypes"):
        missing.append("Field Instrument Types (at least one)")
    return missing


def eval_network_architecture(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _list(p, "communicationProtocols"):
        missing.append("Communication Protocols (at least one)")
    if not _list(p, "scadaPlatforms"):
        missing.append("SCADA/HMI Platform (at least one)")
    if not _list(p, "plcPlatforms"):
        missing.append("PLC Platform (at least one)")
    return missing


def eval_alarm_event_list(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("alarmManagement") is not True:
        missing.append("Alarm Management (must be Yes)")
    if not _list(p, "operatingModes"):
        missing.append("Operating Modes (at least one)")
    return missing


def eval_risk_assessment(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    has_safety_classification = p.get("safetyClassification") in ("sis_sil", "both")
    has_hazardous_area = p.get("hazardousAreaPresent") is True
    if not has_safety_classification and not has_hazardous_area:
        missing.append(
            "Safety Classification (SIS/SIL or Both) OR Hazardous Area Present (Yes)"
        )
    return missing


def eval_fat_document(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("fatRequired") is not True:
        missing.append("FAT Required (must be Yes)")
    if not _list(p, "plcPlatforms"):
        missing.append("PLC Platform (at least one)")
    if not _set(p, "ioCount"):
        missing.append("I/O Count Range")
    if p.get("controlPanelRequired") is None:
        missing.append("Control Panel Required (Yes/No)")
    return missing


def eval_sat_checklist(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("satRequired") is not True:
        missing.append("SAT Required (must be Yes)")
    if not _list(p, "fieldInstrumentTypes"):
        missing.append("Field Instrument Types (at least one)")
    return missing


def eval_om_manual(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("omManualRequired") is not True:
        missing.append("O&M Manual Required (must be Yes)")
    if not _list(p, "plcPlatforms"):
        missing.append("PLC Platform (at least one)")
    return missing


def eval_fsrs(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    has_safety_classification = p.get("safetyClassification") in ("sis_sil", "both")
    if not has_safety_classification:
        missing.append("Safety Classification (SIS/SIL or Both)")
    if not _set(p, "silTarget"):
        missing.append("SIL Target Level")
    if not _list(p, "safetyStandards"):
        missing.append("Safety Standards (at least one)")
    return missing


def eval_cybersecurity_assessment(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if not _list(p, "communicationProtocols"):
        missing.append("Communication Protocols (at least one)")
    if not _list(p, "scadaPlatforms"):
        missing.append("SCADA/HMI Platform (at least one)")
    if not _list_includes(p, "documentationStandards", "iec_62443"):
        missing.append("Documentation Standards must include IEC 62443")
    return missing


def eval_training_materials(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("trainingRequired") is not True:
        missing.append("Training Required (must be Yes)")
    if not _list(p, "trainingTypes"):
        missing.append("Training Types (at least one)")
    return missing


EVALUATORS: dict[str, Callable[[dict[str, Any]], list[str]]] = {
    "BOQ": eval_boq,
    "CONTROL_PHILOSOPHY": eval_control_philosophy,
    "SYSTEM_ARCHITECTURE": eval_system_architecture,
    "SLD": eval_sld,
    "FLOWCHARTS": eval_flowcharts,
    "IO_LIST": eval_io_list,
    "WIRING_SCHEMATICS": eval_wiring_schematics,
    "SDS": eval_sds,
    "PID_CHECKLIST": eval_pid_checklist,
    "INSTRUMENT_INDEX": eval_instrument_index,
    "CABLE_SCHEDULE": eval_cable_schedule,
    "NETWORK_ARCHITECTURE": eval_network_architecture,
    "ALARM_EVENT_LIST": eval_alarm_event_list,
    "RISK_ASSESSMENT": eval_risk_assessment,
    "FAT_DOCUMENT": eval_fat_document,
    "SAT_CHECKLIST": eval_sat_checklist,
    "OM_MANUAL": eval_om_manual,
    "FSRS": eval_fsrs,
    "CYBERSECURITY_ASSESSMENT": eval_cybersecurity_assessment,
    "TRAINING_MATERIALS": eval_training_materials,
}


def evaluate_unlocked_outputs(wizard_data: dict[str, Any]) -> list[dict[str, Any]]:
    """Evaluate all 20 output documents against the submitted wizard data.
    Each entry includes the document metadata plus `unlocked` and `missingFields`."""
    if not isinstance(wizard_data, dict):
        wizard_data = {}
    out: list[dict[str, Any]] = []
    for meta in DOCUMENT_META:
        missing = EVALUATORS[meta["id"]](wizard_data)
        out.append({
            **meta,
            "unlocked": len(missing) == 0,
            "missingFields": missing,
        })
    return out


def is_document_unlocked(document_type: str, wizard_data: dict[str, Any]) -> tuple[bool, list[str]]:
    """Convenience guard for the generate endpoints.
    Returns (unlocked, missing_fields). Raises KeyError for unknown doc types."""
    if document_type not in EVALUATORS:
        raise KeyError(document_type)
    missing = EVALUATORS[document_type](wizard_data if isinstance(wizard_data, dict) else {})
    return (len(missing) == 0, missing)
