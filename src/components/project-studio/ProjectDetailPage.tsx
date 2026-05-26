import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  FileText,
  Info,
  Eye,
  EyeOff,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Clock,
  MapPin,
  Building2,
  Tag,
  Calendar,
  CheckSquare,
  Square,
  FileDown,
  TableProperties,
  Pencil,
} from 'lucide-react';
import { PdfViewerModal } from './PdfViewerModal';
import { BulkPdfDownloadDialog } from './BulkPdfDownloadDialog';
import { exportDocumentAsPdf } from '../../lib/pdfClient';
import { DEFAULT_COMPANY_PROFILE } from '../../types/company-profile';
import type { CompanyProfile } from '../../types/company-profile';
import { useCompanyProfile } from '../../hooks/queries/use-company-profile';
import { parseIoListJson, downloadIoListExcel } from '../../lib/ioListExcelGenerator';
import { glassCardStyle } from '../../styles/glass';
import type {
  Project,
  ProjectDocument,
  OutputDocumentType,
} from '../../types/project-studio';
import type { ProjectWizardData } from '../../types/project-studio';
import { generateDocument } from '../../lib/project-studio/generators/index';
import {
  useProject,
  useUpdateProject,
  useSaveDocument,
} from '../../hooks/queries/use-projects';

// ── Field-level stale detection ───────────────────────────────────────────────

const DOC_AFFECTED_FIELDS: Partial<Record<OutputDocumentType, (keyof ProjectWizardData)[]>> = {
  BOQ: ['projectName','clientName','projectDescription','projectScope','industry','projectPhase',
        'estimatedValue','plcPlatforms','scadaPlatforms','ioCount','fieldInstrumentTypes',
        'controlPanelRequired','numberOfPanels','powerVoltage','safetyClassification',
        'hazardousAreaPresent','atexRequired','fireGasDetection','esdRequired',
        'fatRequired','satRequired','commissioningAssistance'],
  CONTROL_PHILOSOPHY: ['projectName','projectDescription','projectType','projectScope','industry',
        'plcPlatforms','scadaPlatforms','operatingModes','interlocksRequired','interlocksDescription',
        'alarmManagement','alarmStandard','warningsEnabled','safetyClassification',
        'esdRequired','fireGasDetection','fsaRequired','regulatoryControl','trendsHistorian','energyManagement'],
  SYSTEM_ARCHITECTURE: ['projectName','projectDescription','projectType','projectScope','industry',
        'plcPlatforms','scadaPlatforms','communicationProtocols','ioCount',
        'controlPanelRequired','numberOfPanels','safetyClassification','trendsHistorian'],
  SLD: ['projectName','projectScope','industry','powerVoltage','controlPanelRequired',
        'numberOfPanels','hazardousAreaPresent','atexRequired'],
  FLOWCHARTS: ['projectName','projectDescription','projectScope','operatingModes',
        'interlocksRequired','interlocksDescription','safetyClassification',
        'esdRequired','fireGasDetection','regulatoryControl'],
  IO_LIST: ['projectName','projectScope','industry','plcPlatforms','fieldInstrumentTypes',
        'ioCount','safetyClassification','hazardousAreaPresent','communicationProtocols'],
  WIRING_SCHEMATICS: ['projectName','projectScope','plcPlatforms','communicationProtocols',
        'powerVoltage','controlPanelRequired','numberOfPanels','fieldInstrumentTypes','ioCount'],
  SDS: ['projectName','projectDescription','projectScope','industry','plcPlatforms',
        'scadaPlatforms','communicationProtocols','ioCount','operatingModes',
        'interlocksRequired','safetyClassification','fsaRequired'],
  PID_CHECKLIST: ['projectName','projectScope','industry','fieldInstrumentTypes','ioCount',
        'safetyClassification','hazardousAreaPresent','operatingModes','interlocksRequired'],
  INSTRUMENT_INDEX: ['projectName','projectScope','industry','fieldInstrumentTypes','ioCount',
        'communicationProtocols','hazardousAreaPresent','atexRequired'],
  CABLE_SCHEDULE: ['projectName','projectScope','plcPlatforms','fieldInstrumentTypes','ioCount',
        'powerVoltage','controlPanelRequired','numberOfPanels','communicationProtocols'],
  NETWORK_ARCHITECTURE: ['projectName','projectScope','plcPlatforms','scadaPlatforms',
        'communicationProtocols','controlPanelRequired','numberOfPanels','safetyClassification'],
  ALARM_EVENT_LIST: ['projectName','projectScope','industry','plcPlatforms','scadaPlatforms',
        'alarmManagement','alarmStandard','warningsEnabled','smsAlarms','operatingModes'],
  RISK_ASSESSMENT: ['projectName','projectDescription','projectType','projectScope','industry',
        'safetyClassification','silTarget','safetyStandards','hazardousAreaPresent',
        'hazardousAreaClassification','atexRequired','fireGasDetection','esdRequired',
        'fsaRequired','operatingModes','interlocksRequired','hazopStatus'],
  FAT_DOCUMENT: ['projectName','clientName','projectScope','plcPlatforms','scadaPlatforms',
        'ioCount','fieldInstrumentTypes','fatRequired','fatLocation','safetyClassification',
        'operatingModes','loopChecks','performanceTesting','thirdPartyWitness'],
  SAT_CHECKLIST: ['projectName','clientName','projectScope','plcPlatforms','fieldInstrumentTypes',
        'ioCount','satRequired','loopChecks','commissioningAssistance','performanceTesting','safetyClassification'],
  OM_MANUAL: ['projectName','clientName','companyName','projectDescription','projectScope',
        'industry','plcPlatforms','scadaPlatforms','communicationProtocols',
        'fieldInstrumentTypes','ioCount','operatingModes','alarmManagement','omManualRequired'],
  FSRS: ['projectName','projectScope','industry','safetyClassification','silTarget',
        'safetyStandards','hazardousAreaPresent','hazardousAreaClassification',
        'fireGasDetection','esdRequired','fsaRequired','operatingModes',
        'interlocksRequired','interlocksDescription','hazopStatus'],
  CYBERSECURITY_ASSESSMENT: ['projectName','projectScope','industry','plcPlatforms',
        'scadaPlatforms','communicationProtocols','controlPanelRequired','safetyClassification'],
  TRAINING_MATERIALS: ['projectName','projectDescription','projectScope','industry',
        'plcPlatforms','scadaPlatforms','operatingModes','alarmManagement',
        'trainingRequired','trainingTypes'],
};

/** Returns true if any wizard field that affects this document type was
 *  changed (per project.wizardDataChanges) AFTER the doc was last generated. */
function isDocAffectedByFieldChange(
  doc    : ProjectDocument,
  project: Project,
): boolean {
  const changes = project.wizardDataChanges;
  if (!changes || Object.keys(changes).length === 0) return false;
  const snap = doc.projectSnapshotAt ?? doc.generatedAt ?? doc.createdAt;
  if (!snap) return false;
  const snapTime = new Date(snap).getTime();
  const affected = DOC_AFFECTED_FIELDS[doc.documentType] ?? [];
  return affected.some(field => {
    const t = changes[field as string];
    return t !== undefined && new Date(t).getTime() > snapTime;
  });
}

// ── BOQ total parser ─────────────────────────────────────────────────────────

function parseBOQTotal(content: string): string | null {
  const lines = content.split('\n');
  // Search backwards for a table row containing "grand total" or "total"
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!/grand.{0,15}total|total/i.test(line)) continue;
    // Extract a currency amount: optional currency code + digits + optional decimals
    // Matches: USD 1,250,000 | AED 1,250,000 | $1,250,000 | 1,250,000.00
    const match = line.match(/(?:[A-Z]{2,3}\s*|[$€£¥])\s*[\d,]+(?:\.\d{1,2})?|[\d,]{5,}(?:\.\d{1,2})?/);
    if (match) return match[0].trim();
  }
  return null;
}

// ── Supabase-backed persistence ───────────────────────────────────────────────
// The component still keeps `project` / `documents` in local state for snappy
// UI updates (regenerate, edit, etc.). The two helpers below sync those local
// updates back to Supabase via the mutation hooks that the component owns.
// They're set up by `useDetailPagePersistence` below — wrapping mutations so
// the rest of the file can call them like normal functions.

// ── Shared styles ────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: '100%',
  background: 'var(--rover-glass)',
  border: '1px solid var(--rover-glass-border)',
  borderRadius: '12px',
  padding: '12px 16px',
  color: 'var(--rover-text)',
  fontSize: '14px',
  outline: 'none',
  fontFamily: 'inherit',
};

// ── Status badge ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: Project['status'] }) {
  const cfg: Record<Project['status'], { label: string; color: string; bg: string }> = {
    draft: { label: 'Draft', color: 'var(--rover-text-secondary)', bg: 'rgba(255,255,255,0.06)' },
    in_progress: { label: 'In Progress', color: '#ff6b35', bg: 'rgba(255,107,53,0.12)' },
    complete: { label: 'Complete', color: '#30d158', bg: 'rgba(48,209,88,0.12)' },
  };
  const { label, color, bg } = cfg[status];
  return (
    <span
      style={{
        padding: '3px 10px',
        borderRadius: '999px',
        fontSize: '11px',
        fontWeight: 600,
        color,
        background: bg,
        border: `1px solid ${color}33`,
        letterSpacing: '0.04em',
      }}
    >
      {label}
    </span>
  );
}

// ── Document status icon ──────────────────────────────────────────────────────

function DocStatusIcon({ status }: { status: ProjectDocument['status'] }) {
  switch (status) {
    case 'complete':
      return <CheckCircle2 size={14} color="#30d158" />;
    case 'generating':
      return <Loader2 size={14} color="#ff6b35" style={{ animation: 'spin 1s linear infinite' }} />;
    case 'error':
      return <AlertCircle size={14} color="#ff453a" />;
    default:
      return <Clock size={14} color="var(--rover-text-tertiary)" />;
  }
}

// ── Document card ─────────────────────────────────────────────────────────────

interface DocCardProps {
  doc              : ProjectDocument;
  project          : Project;
  isSelected       : boolean;
  onToggleSelect   : (id: string) => void;
  onView           : (doc: ProjectDocument) => void;
  onDownloadPdf    : (doc: ProjectDocument) => void;
  onDownloadExcel? : (doc: ProjectDocument) => void;
  onRegenerate     : (doc: ProjectDocument) => void;
  isRegenerating   : boolean;
}

const DocCard: React.FC<DocCardProps> = ({
  doc, project, isSelected, onToggleSelect, onView, onDownloadPdf, onDownloadExcel, onRegenerate, isRegenerating,
}) => {
  const [dlLoading,    setDlLoading]    = useState(false);
  const [xlLoading,    setXlLoading]    = useState(false);
  const [dlMenuOpen,   setDlMenuOpen]   = useState(false);
  const [dlMenuPos,    setDlMenuPos]    = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const [amountBlurred, setAmountBlurred] = useState(true);
  const dlBtnRef = React.useRef<HTMLButtonElement>(null);

  const isDone   = doc.status === 'complete';
  const isIoList = doc.documentType === 'IO_LIST';

  // Outdated when relevant wizard fields were changed after this doc was generated
  const isOutdated = isDone && isDocAffectedByFieldChange(doc, project);

  const handleDownloadPdf = async () => {
    setDlMenuOpen(false);
    if (dlLoading || !isDone) return;
    setDlLoading(true);
    try { await onDownloadPdf(doc); } finally { setDlLoading(false); }
  };

  const handleDownloadExcel = () => {
    setDlMenuOpen(false);
    if (xlLoading || !isDone || !onDownloadExcel) return;
    setXlLoading(true);
    try { onDownloadExcel(doc); } finally { setXlLoading(false); }
  };

  return (
    <div
      style={{
        ...glassCardStyle,
        borderRadius: '14px', padding: '16px',
        display: 'flex', flexDirection: 'column', gap: '12px',
        transition: 'border-color 0.15s, box-shadow 0.15s',
        border: isSelected ? '1px solid rgba(255,107,53,0.5)' : undefined,
        boxShadow: isSelected ? '0 0 0 2px rgba(255,107,53,0.12)' : undefined,
      }}
      onMouseEnter={(e) => {
        if (!isSelected) (e.currentTarget as HTMLDivElement).style.borderColor = 'rgba(255,255,255,0.14)';
      }}
      onMouseLeave={(e) => {
        if (!isSelected) (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--rover-glass-border)';
      }}
    >
      {/* Top row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
        <button
          onClick={() => isDone && onToggleSelect(doc.id)}
          style={{
            background: 'none', border: 'none', padding: 0,
            cursor: isDone ? 'pointer' : 'default',
            color: isSelected ? '#ff6b35' : 'var(--rover-text-tertiary)',
            opacity: isDone ? 1 : 0.3, flexShrink: 0, marginTop: '2px',
          }}
        >
          {isSelected ? <CheckSquare size={15} /> : <Square size={15} />}
        </button>

        <div style={{
          width: '32px', height: '32px', borderRadius: '8px',
          background: 'rgba(255,107,53,0.1)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <FileText size={15} color="#ff6b35" />
        </div>

        <div style={{ flex: 1 }} />
        <DocStatusIcon status={doc.status} />
      </div>

      {/* Title + version */}
      <div>
        <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--rover-text)', marginBottom: '4px', lineHeight: '1.3' }}>
          {doc.title}
        </div>
        <div style={{ fontSize: '10px', color: 'var(--rover-text-tertiary)', fontFamily: 'monospace' }}>
          v{doc.version} · {doc.generatedAt ? new Date(doc.generatedAt).toLocaleDateString('en-GB') : '—'}
        </div>
      </div>

      {/* BOQ total amount */}
      {doc.documentType === 'BOQ' && isDone && (() => {
        const total = parseBOQTotal(doc.content ?? '');
        if (!total) return null;
        return (
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '8px 10px', borderRadius: '8px',
            background: 'rgba(48,209,88,0.06)', border: '1px solid rgba(48,209,88,0.18)',
          }}>
            <div>
              <div style={{ fontSize: '9px', fontWeight: 700, color: 'rgba(48,209,88,0.7)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '2px' }}>Grand Total</div>
              <div style={{
                fontSize: '14px', fontWeight: 800, color: '#30d158',
                filter: amountBlurred ? 'blur(6px)' : 'none',
                transition: 'filter 0.2s', userSelect: amountBlurred ? 'none' : 'auto',
              }}>
                {total}
              </div>
            </div>
            <button
              onClick={() => setAmountBlurred(v => !v)}
              title={amountBlurred ? 'Show amount' : 'Hide amount'}
              style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: 'rgba(48,209,88,0.6)' }}
            >
              {amountBlurred
                ? <Eye size={13} />
                : <EyeOff size={13} />}
            </button>
          </div>
        );
      })()}

      {/* Warning banner */}
      {isOutdated && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: '6px',
          padding: '7px 10px', borderRadius: '8px',
          background: 'rgba(255,159,10,0.06)', border: '1px solid rgba(255,159,10,0.20)',
        }}>
          <AlertCircle size={11} color="#ff9f0a" style={{ flexShrink: 0 }} />
          <span style={{ fontSize: '10.5px', color: '#ff9f0a', fontWeight: 600 }}>
            Project info updated — click ↺ to regenerate latest version
          </span>
        </div>
      )}

      {/* Actions */}
      <div style={{ display: 'flex', gap: '5px', paddingTop: '4px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>

        {/* View */}
        <button
          onClick={() => isDone && onView(doc)}
          disabled={!isDone}
          title="View document"
          style={{
            flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px',
            padding: '7px', borderRadius: '7px',
            border: isDone ? '1px solid rgba(255,107,53,0.3)' : '1px solid rgba(255,255,255,0.08)',
            background: isDone ? 'rgba(255,107,53,0.08)' : 'transparent',
            color: isDone ? '#ff6b35' : 'var(--rover-text-tertiary)',
            fontSize: '11px', fontWeight: 600,
            cursor: isDone ? 'pointer' : 'not-allowed', outline: 'none', transition: 'all 0.15s',
          }}
        >
          <Eye size={11} /> View
        </button>

        {/* Download — dropdown with all formats */}
        <div style={{ flex: 1, position: 'relative' }}>
          <button
            ref={dlBtnRef}
            onClick={() => {
              if (!isDone) return;
              const rect = dlBtnRef.current?.getBoundingClientRect();
              if (rect) {
                const MENU_H = 176; // approximate dropdown height
                const spaceBelow = window.innerHeight - rect.bottom;
                const pos = spaceBelow >= MENU_H + 8
                  ? { top: rect.bottom + 6, left: rect.left, width: rect.width }
                  : { bottom: window.innerHeight - rect.top + 6, left: rect.left, width: rect.width };
                setDlMenuPos(pos);
              }
              setDlMenuOpen((v) => !v);
            }}
            disabled={!isDone || dlLoading || xlLoading}
            title="Download"
            style={{
              width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px',
              padding: '7px', borderRadius: '7px',
              border: isDone ? '1px solid rgba(255,107,53,0.3)' : '1px solid rgba(255,255,255,0.08)',
              background: isDone ? 'rgba(255,107,53,0.08)' : 'transparent',
              color: isDone ? '#ff6b35' : 'var(--rover-text-tertiary)',
              fontSize: '11px', fontWeight: 600,
              cursor: isDone ? 'pointer' : 'not-allowed', outline: 'none', transition: 'all 0.15s',
              opacity: (dlLoading || xlLoading) ? 0.6 : 1,
            }}
          >
            {(dlLoading || xlLoading)
              ? <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />
              : <FileDown size={11} />}
            Download
          </button>

          {dlMenuOpen && dlMenuPos && createPortal(
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 9998 }} onClick={() => setDlMenuOpen(false)} />
              <div style={{
                position: 'fixed',
                ...(dlMenuPos.top    !== undefined ? { top: `${dlMenuPos.top}px` }    : {}),
                ...(dlMenuPos.bottom !== undefined ? { bottom: `${dlMenuPos.bottom}px` } : {}),
                left: `${dlMenuPos.left}px`,
                minWidth: '200px',
                zIndex: 9999, borderRadius: '10px', overflow: 'hidden',
                background: 'rgba(18,18,20,0.97)',
                border: '1px solid rgba(255,255,255,0.10)',
                boxShadow: '0 8px 28px rgba(0,0,0,0.55)',
                backdropFilter: 'blur(20px)',
              }}>
                {/* PDF */}
                <button onClick={handleDownloadPdf} style={fmtItemStyle}>
                  <FileDown size={12} style={{ color: '#ff6b35' }} />
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--rover-text)' }}>PDF</div>
                    <div style={{ fontSize: '10px', color: 'var(--rover-text-tertiary)' }}>A4 document</div>
                  </div>
                </button>

                {/* Excel — IO_LIST only */}
                {isIoList ? (
                  <button onClick={handleDownloadExcel} style={fmtItemStyle}>
                    <TableProperties size={12} style={{ color: '#30d158' }} />
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--rover-text)' }}>Excel</div>
                      <div style={{ fontSize: '10px', color: 'var(--rover-text-tertiary)' }}>IO List spreadsheet (.xlsx)</div>
                    </div>
                  </button>
                ) : (
                  <div style={{ ...fmtItemStyle, opacity: 0.4, cursor: 'not-allowed' }}>
                    <TableProperties size={12} style={{ color: '#aaa' }} />
                    <div>
                      <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--rover-text)' }}>Excel</div>
                      <div style={{ fontSize: '10px', color: 'var(--rover-text-tertiary)' }}>Not available for this document type</div>
                    </div>
                  </div>
                )}

                {/* DWG — future */}
                <div style={{ ...fmtItemStyle, opacity: 0.35, cursor: 'not-allowed', borderBottom: 'none' }}>
                  <FileText size={12} style={{ color: '#aaa' }} />
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--rover-text)' }}>DWG / CAD</div>
                    <div style={{ fontSize: '10px', color: 'var(--rover-text-tertiary)' }}>Coming soon</div>
                  </div>
                </div>
              </div>
            </>,
            document.body
          )}
        </div>

        {/* Regenerate */}
        <button
          onClick={() => onRegenerate(doc)}
          disabled={isRegenerating}
          title="Regenerate with AI"
          style={{
            width: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '7px', borderRadius: '7px',
            border: isOutdated ? '1px solid rgba(255,159,10,0.35)' : '1px solid rgba(255,255,255,0.08)',
            background: isOutdated ? 'rgba(255,159,10,0.08)' : 'transparent',
            color: isRegenerating ? 'var(--rover-text-tertiary)'
                 : isOutdated ? '#ff9f0a'
                 : 'var(--rover-text-secondary)',
            cursor: isRegenerating ? 'not-allowed' : 'pointer', outline: 'none', transition: 'all 0.15s',
          }}
        >
          <RefreshCw size={11} style={isRegenerating ? { animation: 'spin 1s linear infinite' } : {}} />
        </button>
      </div>
    </div>
  );
};

const fmtItemStyle: React.CSSProperties = {
  width: '100%', display: 'flex', alignItems: 'center', gap: '10px',
  padding: '9px 12px', background: 'none', border: 'none',
  borderBottom: '1px solid rgba(255,255,255,0.06)',
  cursor: 'pointer', textAlign: 'left', transition: 'background 0.1s',
};

// ── Editable info tab ─────────────────────────────────────────────────────────

const EDIT_INPUT: React.CSSProperties = {
  width: '100%', background: 'var(--rover-glass)',
  border: '1px solid var(--rover-glass-border)', borderRadius: '10px',
  padding: '9px 13px', color: 'var(--rover-text)', fontSize: '13px',
  outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box',
};
const EDIT_LABEL: React.CSSProperties = {
  display: 'block', fontSize: '10px', fontWeight: 700,
  textTransform: 'uppercase', letterSpacing: '0.07em',
  color: 'var(--rover-text-tertiary)', marginBottom: '5px',
};
const DISPLAY_VAL: React.CSSProperties = {
  background: 'var(--rover-glass)', border: '1px solid var(--rover-glass-border)',
  borderRadius: '10px', padding: '9px 13px', color: 'var(--rover-text)',
  fontSize: '13px', minHeight: '38px', wordBreak: 'break-word',
};

function EField({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <label style={EDIT_LABEL}>{label}</label>
      <div style={DISPLAY_VAL}>{value || <span style={{ color: 'var(--rover-text-tertiary)' }}>—</span>}</div>
    </div>
  );
}

function EInput({ label, value, onChange, multiline }: {
  label: string; value: string;
  onChange: (v: string) => void; multiline?: boolean;
}) {
  return (
    <div>
      <label style={EDIT_LABEL}>{label}</label>
      {multiline
        ? <textarea rows={3} value={value} onChange={e => onChange(e.target.value)}
            style={{ ...EDIT_INPUT, resize: 'vertical' }} />
        : <input value={value} onChange={e => onChange(e.target.value)} style={EDIT_INPUT} />}
    </div>
  );
}

function ESelect({ label, value, options, onChange }: {
  label: string; value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label style={EDIT_LABEL}>{label}</label>
      <select value={value} onChange={e => onChange(e.target.value)}
        style={{ ...EDIT_INPUT, cursor: 'pointer' }}>
        <option value="">— Select —</option>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

function EMulti({ label, value, options, onChange }: {
  label: string; value: string[];
  options: { value: string; label: string }[];
  onChange: (v: string[]) => void;
}) {
  const toggle = (v: string) =>
    onChange(value.includes(v) ? value.filter(x => x !== v) : [...value, v]);
  return (
    <div>
      <label style={EDIT_LABEL}>{label}</label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', paddingTop: '2px' }}>
        {options.map(o => {
          const sel = value.includes(o.value);
          return (
            <button key={o.value} onClick={() => toggle(o.value)} style={{
              padding: '4px 11px', borderRadius: '999px', fontSize: '11px', fontWeight: 500,
              border: sel ? '1px solid rgba(255,107,53,0.5)' : '1px solid rgba(255,255,255,0.12)',
              background: sel ? 'rgba(255,107,53,0.14)' : 'rgba(255,255,255,0.04)',
              color: sel ? '#ff6b35' : 'var(--rover-text-secondary)',
              cursor: 'pointer', outline: 'none', transition: 'all 0.1s',
            }}>{o.label}</button>
          );
        })}
      </div>
    </div>
  );
}

function EBool({ label, value, onChange }: {
  label: string; value: boolean | null;
  onChange: (v: boolean | null) => void;
}) {
  const btn = (v: boolean | null, txt: string) => (
    <button onClick={() => onChange(v)} style={{
      flex: 1, padding: '7px', borderRadius: '8px', fontSize: '11px', fontWeight: 600,
      border: value === v ? '1px solid rgba(255,107,53,0.5)' : '1px solid rgba(255,255,255,0.1)',
      background: value === v ? 'rgba(255,107,53,0.12)' : 'rgba(255,255,255,0.04)',
      color: value === v ? '#ff6b35' : 'var(--rover-text-secondary)',
      cursor: 'pointer', outline: 'none',
    }}>{txt}</button>
  );
  return (
    <div>
      <label style={EDIT_LABEL}>{label}</label>
      <div style={{ display: 'flex', gap: '6px' }}>
        {btn(true, 'Yes')}{btn(false, 'No')}{btn(null, 'N/A')}
      </div>
    </div>
  );
}

// ── Section wrapper ───────────────────────────────────────────────────────────

interface SectionProps {
  title   : string;
  children: (editing: boolean) => React.ReactNode;
  onSave  : () => void;
  onCancel: () => void;
}

function EditSection({ title, children, onSave, onCancel }: SectionProps) {
  const [editing, setEditing] = useState(false);
  return (
    <div style={{
      ...glassCardStyle, borderRadius: '14px', padding: '18px 20px',
      display: 'flex', flexDirection: 'column', gap: '14px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0, fontSize: '12px', fontWeight: 700, color: '#ff6b35',
          textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          {title}
        </h3>
        {!editing && (
          <button onClick={() => setEditing(true)} style={{
            display: 'flex', alignItems: 'center', gap: '4px',
            background: 'none', border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '7px', padding: '4px 10px',
            color: 'var(--rover-text-secondary)', fontSize: '11px', fontWeight: 500,
            cursor: 'pointer', outline: 'none', transition: 'all 0.15s',
          }}>
            <Pencil size={11} /> Edit
          </button>
        )}
      </div>

      {children(editing)}

      {editing && (
        <div style={{ display: 'flex', gap: '8px', paddingTop: '4px',
          borderTop: '1px solid rgba(255,255,255,0.06)' }}>
          <button onClick={() => { onSave(); setEditing(false); }} style={{
            flex: 1, padding: '8px', borderRadius: '8px', fontSize: '12px', fontWeight: 600,
            border: '1px solid rgba(255,107,53,0.4)', background: 'rgba(255,107,53,0.12)',
            color: '#ff6b35', cursor: 'pointer', outline: 'none',
          }}>Save</button>
          <button onClick={() => { onCancel(); setEditing(false); }} style={{
            flex: 1, padding: '8px', borderRadius: '8px', fontSize: '12px', fontWeight: 600,
            border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)',
            color: 'var(--rover-text-secondary)', cursor: 'pointer', outline: 'none',
          }}>Cancel</button>
        </div>
      )}
    </div>
  );
}

// ── Label maps ────────────────────────────────────────────────────────────────
const OPT = {
  projectType: [
    { value: 'new_installation', label: 'New Installation' },
    { value: 'upgrade_retrofit', label: 'Upgrade / Retrofit' },
    { value: 'migration', label: 'Platform Migration' },
    { value: 'expansion', label: 'System Expansion' },
    { value: 'feasibility_study', label: 'Feasibility Study' },
    { value: 'maintenance_support', label: 'Maintenance & Support' },
  ],
  projectScope: [
    { value: 'plc_programming', label: 'PLC Programming' },
    { value: 'scada_hmi', label: 'SCADA / HMI' },
    { value: 'electrical_design', label: 'Electrical Design' },
    { value: 'instrumentation', label: 'Instrumentation' },
    { value: 'network_comms', label: 'Network & Comms' },
    { value: 'safety_sis', label: 'Safety / SIS' },
    { value: 'drive_systems', label: 'Drive Systems' },
    { value: 'mcc_panel', label: 'MCC / Panel' },
    { value: 'field_wiring', label: 'Field Wiring' },
    { value: 'commissioning_only', label: 'Commissioning Only' },
  ],
  industry: [
    { value: 'oil_gas', label: 'Oil & Gas' },
    { value: 'water_wastewater', label: 'Water & Wastewater' },
    { value: 'power_energy', label: 'Power & Energy' },
    { value: 'food_beverage', label: 'Food & Beverage' },
    { value: 'pharmaceutical', label: 'Pharmaceutical' },
    { value: 'chemical', label: 'Chemical' },
    { value: 'building_automation', label: 'Building Automation' },
    { value: 'manufacturing', label: 'Manufacturing' },
    { value: 'mining', label: 'Mining' },
    { value: 'marine', label: 'Marine' },
    { value: 'entertainment', label: 'Entertainment' },
    { value: 'other', label: 'Other' },
  ],
  projectPhase: [
    { value: 'concept_feed', label: 'Concept / FEED' },
    { value: 'detailed_design', label: 'Detailed Design' },
    { value: 'procurement', label: 'Procurement' },
    { value: 'installation', label: 'Installation' },
    { value: 'commissioning', label: 'Commissioning' },
    { value: 'handover_asbuilt', label: 'Handover / As-Built' },
  ],
  estimatedValue: [
    { value: 'lt_50k', label: '< $50K' },
    { value: '50k_250k', label: '$50K – $250K' },
    { value: '250k_1m', label: '$250K – $1M' },
    { value: '1m_5m', label: '$1M – $5M' },
    { value: 'gt_5m', label: '> $5M' },
  ],
  plcPlatforms: [
    { value: 'siemens_tia', label: 'Siemens TIA Portal' },
    { value: 'rockwell_studio5000', label: 'Rockwell Studio 5000' },
    { value: 'schneider_ecostruxure', label: 'Schneider EcoStruxure' },
    { value: 'abb_automation_builder', label: 'ABB Automation Builder' },
    { value: 'mitsubishi_gx_works', label: 'Mitsubishi GX Works' },
    { value: 'omron_sysmac', label: 'OMRON Sysmac' },
    { value: 'beckhoff_twincat', label: 'Beckhoff TwinCAT' },
    { value: 'codesys', label: 'CODESYS' },
    { value: 'other', label: 'Other' },
  ],
  scadaPlatforms: [
    { value: 'siemens_wincc', label: 'Siemens WinCC' },
    { value: 'wonderware_aveva', label: 'Wonderware / AVEVA' },
    { value: 'factorytalk_view', label: 'FactoryTalk View' },
    { value: 'ignition', label: 'Ignition' },
    { value: 'citect', label: 'Citect SCADA' },
    { value: 'pcvue', label: 'PcVue' },
    { value: 'aveva_system_platform', label: 'AVEVA System Platform' },
    { value: 'other', label: 'Other' },
    { value: 'none', label: 'None / Local HMI' },
  ],
  communicationProtocols: [
    { value: 'profibus', label: 'PROFIBUS' },
    { value: 'profinet', label: 'PROFINET' },
    { value: 'ethernet_ip', label: 'EtherNet/IP' },
    { value: 'modbus_rtu', label: 'Modbus RTU' },
    { value: 'modbus_tcp', label: 'Modbus TCP' },
    { value: 'devicenet', label: 'DeviceNet' },
    { value: 'canopen', label: 'CANopen' },
    { value: 'opc_ua', label: 'OPC UA' },
    { value: 'mqtt', label: 'MQTT' },
    { value: 'dnp3', label: 'DNP3' },
    { value: 'iec_61850', label: 'IEC 61850' },
    { value: 'other', label: 'Other' },
  ],
  fieldInstrumentTypes: [
    { value: 'pressure_transmitters', label: 'Pressure Transmitters' },
    { value: 'temperature_sensors', label: 'Temperature Sensors' },
    { value: 'flow_meters', label: 'Flow Meters' },
    { value: 'level_transmitters', label: 'Level Transmitters' },
    { value: 'valve_positioners', label: 'Valve Positioners' },
    { value: 'actuators', label: 'Actuators' },
    { value: 'vfds_drives', label: 'VFDs / Drives' },
    { value: 'analyzers', label: 'Analyzers' },
    { value: 'switches', label: 'Switches' },
    { value: 'other', label: 'Other' },
  ],
  ioCount: [
    { value: 'lt_50', label: '< 50' },
    { value: '50_200', label: '50 – 200' },
    { value: '200_500', label: '200 – 500' },
    { value: '500_1000', label: '500 – 1000' },
    { value: '1000_2000', label: '1000 – 2000' },
    { value: 'gt_2000', label: '> 2000' },
  ],
  powerVoltage: [
    { value: '24vdc', label: '24 VDC' },
    { value: '110vac', label: '110 VAC' },
    { value: '220vac', label: '220 VAC' },
    { value: '415vac_3phase', label: '415 VAC 3-Phase' },
    { value: 'mixed', label: 'Mixed' },
  ],
  safetyClassification: [
    { value: 'standard', label: 'Standard' },
    { value: 'sis_sil', label: 'SIS / SIL' },
    { value: 'both', label: 'Both' },
  ],
  silTarget: [
    { value: 'sil1', label: 'SIL 1' },
    { value: 'sil2', label: 'SIL 2' },
    { value: 'sil3', label: 'SIL 3' },
  ],
  safetyStandards: [
    { value: 'iec_61511', label: 'IEC 61511' },
    { value: 'iec_61508', label: 'IEC 61508' },
    { value: 'iso_13849', label: 'ISO 13849' },
    { value: 'en_62061', label: 'EN 62061' },
    { value: 'other', label: 'Other' },
  ],
  hazardousAreaClassification: [
    { value: 'zone_0', label: 'Zone 0' },
    { value: 'zone_1', label: 'Zone 1' },
    { value: 'zone_2', label: 'Zone 2' },
    { value: 'zone_20', label: 'Zone 20' },
    { value: 'zone_21', label: 'Zone 21' },
    { value: 'zone_22', label: 'Zone 22' },
    { value: 'class_i_div_1', label: 'Class I Div 1' },
    { value: 'class_i_div_2', label: 'Class I Div 2' },
    { value: 'nec_cec', label: 'NEC/CEC' },
  ],
  operatingModes: [
    { value: 'auto', label: 'Auto' },
    { value: 'manual', label: 'Manual' },
    { value: 'semi_auto', label: 'Semi-Auto' },
    { value: 'remote', label: 'Remote' },
    { value: 'local', label: 'Local' },
    { value: 'maintenance', label: 'Maintenance' },
    { value: 'safe_state', label: 'Safe State' },
  ],
  alarmStandard: [
    { value: 'eemua_191', label: 'EEMUA 191' },
    { value: 'isa_18_2', label: 'ISA-18.2' },
    { value: 'site_specific', label: 'Site Specific' },
  ],
  hazopStatus: [
    { value: 'already_done', label: 'Already Done' },
    { value: 'to_be_done', label: 'To Be Done' },
    { value: 'not_required', label: 'Not Required' },
  ],
  trainingTypes: [
    { value: 'operator', label: 'Operator' },
    { value: 'maintenance', label: 'Maintenance' },
    { value: 'plc_scada_advanced', label: 'PLC/SCADA Advanced' },
  ],
  documentationStandards: [
    { value: 'iec_61131_3', label: 'IEC 61131-3' },
    { value: 'iec_62443', label: 'IEC 62443' },
    { value: 'iso_9001', label: 'ISO 9001' },
    { value: 'client_specific', label: 'Client Specific' },
  ],
  drawingStandard: [
    { value: 'iec_iso', label: 'IEC / ISO' },
    { value: 'ansi_ieee', label: 'ANSI / IEEE' },
    { value: 'bs', label: 'BS' },
    { value: 'client_specific', label: 'Client Specific' },
    { value: 'not_applicable', label: 'Not Applicable' },
  ],
  deliverableFormats: [
    { value: 'pdf', label: 'PDF' },
    { value: 'docx', label: 'DOCX' },
    { value: 'xlsx', label: 'XLSX' },
    { value: 'dwg', label: 'DWG' },
    { value: 'vsdx', label: 'VSDX' },
    { value: 'native_plc', label: 'Native PLC' },
  ],
  language: [
    { value: 'english', label: 'English' },
    { value: 'arabic', label: 'Arabic' },
    { value: 'french', label: 'French' },
    { value: 'german', label: 'German' },
    { value: 'other', label: 'Other' },
  ],
  units: [
    { value: 'si_metric', label: 'SI / Metric' },
    { value: 'imperial', label: 'Imperial' },
    { value: 'mixed', label: 'Mixed' },
  ],
  revisionControl: [
    { value: 'manual', label: 'Manual' },
    { value: 'git', label: 'Git' },
    { value: 'sharepoint', label: 'SharePoint' },
    { value: 'client_system', label: 'Client System' },
  ],
} as const;

// ── Main InfoTab component ─────────────────────────────────────────────────────

function InfoTab({ project, onSave }: {
  project: Project;
  onSave : (updated: Project) => void;
}) {
  const wd = project.wizardData as ProjectWizardData;

  // Per-section local edit state — only active while editing
  const [identity,    setIdentity]    = useState({ ...wd });
  const [typeScope,   setTypeScope]   = useState({ ...wd });
  const [techState,   setTechState]   = useState({ ...wd });
  const [safetyState, setSafetyState] = useState({ ...wd });
  const [opsState,    setOpsState]    = useState({ ...wd });
  const [testState,   setTestState]   = useState({ ...wd });
  const [delivState,  setDelivState]  = useState({ ...wd });

  // Sync local state when project changes (e.g. after regeneration)
  useEffect(() => {
    const w = project.wizardData as ProjectWizardData;
    setIdentity({ ...w }); setTypeScope({ ...w }); setTechState({ ...w });
    setSafetyState({ ...w }); setOpsState({ ...w }); setTestState({ ...w });
    setDelivState({ ...w });
  }, [project.wizardData]);

  function saveSection(
    newPartial : Partial<ProjectWizardData>,
    oldPartial : Partial<ProjectWizardData>,
  ) {
    const now = new Date().toISOString();
    const changedKeys = (Object.keys(newPartial) as (keyof ProjectWizardData)[])
      .filter(k => JSON.stringify(newPartial[k]) !== JSON.stringify(oldPartial[k]));

    const updatedChanges: Record<string, string> = { ...(project.wizardDataChanges ?? {}) };
    for (const k of changedKeys) updatedChanges[k as string] = now;

    const updatedWizardData = { ...(project.wizardData ?? {}), ...newPartial };

    const updated: Project = {
      ...project,
      name        : (newPartial.projectName   as string | undefined) ?? project.name,
      clientName  : (newPartial.clientName    as string | undefined) ?? project.clientName,
      companyName : (newPartial.companyName   as string | undefined) ?? project.companyName,
      description : (newPartial.projectDescription as string | undefined) ?? project.description,
      wizardData  : updatedWizardData,
      wizardDataChanges: updatedChanges,
      updatedAt   : now,
    };
    onSave(updated);
  }

  const identityFields = ['projectName','referenceTag','clientName','companyName','projectCity','projectCountry','projectDescription'] as const;
  const typeScopeFields = ['projectType','projectScope','industry','projectPhase','estimatedValue'] as const;
  const techFields = ['plcPlatforms','scadaPlatforms','communicationProtocols','fieldInstrumentTypes','ioCount','powerVoltage','controlPanelRequired','numberOfPanels'] as const;
  const safetyFields = ['safetyClassification','silTarget','safetyStandards','hazardousAreaPresent','hazardousAreaClassification','atexRequired','fireGasDetection','esdRequired','fsaRequired'] as const;
  const opsFields = ['operatingModes','interlocksRequired','interlocksDescription','alarmManagement','alarmStandard','smsAlarms','warningsEnabled','trendsHistorian','energyManagement','regulatoryControl'] as const;
  const testFields = ['fatRequired','fatLocation','satRequired','loopChecks','commissioningAssistance','performanceTesting','thirdPartyWitness','hazopStatus','omManualRequired','trainingRequired','trainingTypes'] as const;
  const delivFields = ['documentationStandards','drawingStandard','deliverableFormats','language','units','revisionControl','targetCompletionDate','specialRequirements'] as const;

  type WD = ProjectWizardData;
  const pick = <K extends keyof WD>(obj: Partial<WD>, keys: readonly K[]): Pick<WD, K> =>
    Object.fromEntries(keys.map(k => [k, obj[k]])) as Pick<WD, K>;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '20px', paddingBottom: '24px' }}>

      {/* ── Identity ── */}
      <EditSection title="Project Identity"
        onSave={() => saveSection(pick(identity, identityFields), pick(wd, identityFields))}
        onCancel={() => setIdentity({ ...wd })}>
        {(editing) => editing ? (<>
          <EInput label="Project Name" value={identity.projectName ?? ''} onChange={v => setIdentity(s => ({ ...s, projectName: v }))} />
          <EInput label="Reference Tag" value={identity.referenceTag ?? ''} onChange={v => setIdentity(s => ({ ...s, referenceTag: v }))} />
          <EInput label="Client" value={identity.clientName ?? ''} onChange={v => setIdentity(s => ({ ...s, clientName: v }))} />
          <EInput label="Company" value={identity.companyName ?? ''} onChange={v => setIdentity(s => ({ ...s, companyName: v }))} />
          <EInput label="City" value={identity.projectCity ?? ''} onChange={v => setIdentity(s => ({ ...s, projectCity: v }))} />
          <EInput label="Country" value={identity.projectCountry ?? ''} onChange={v => setIdentity(s => ({ ...s, projectCountry: v }))} />
          <EInput label="Description" value={identity.projectDescription ?? ''} onChange={v => setIdentity(s => ({ ...s, projectDescription: v }))} multiline />
        </>) : (<>
          <EField label="Project Name" value={wd.projectName} />
          <EField label="Reference Tag" value={wd.referenceTag} />
          <EField label="Client" value={wd.clientName} />
          <EField label="Company" value={wd.companyName} />
          <EField label="Location" value={[wd.projectCity, wd.projectCountry].filter(Boolean).join(', ')} />
          <EField label="Description" value={wd.projectDescription} />
        </>)}
      </EditSection>

      {/* ── Type & Scope ── */}
      <EditSection title="Type & Scope"
        onSave={() => saveSection(pick(typeScope, typeScopeFields), pick(wd, typeScopeFields))}
        onCancel={() => setTypeScope({ ...wd })}>
        {(editing) => editing ? (<>
          <ESelect label="Project Type" value={typeScope.projectType ?? ''} options={OPT.projectType} onChange={v => setTypeScope(s => ({ ...s, projectType: v as WD['projectType'] }))} />
          <ESelect label="Industry" value={typeScope.industry ?? ''} options={OPT.industry} onChange={v => setTypeScope(s => ({ ...s, industry: v as WD['industry'] }))} />
          <ESelect label="Phase" value={typeScope.projectPhase ?? ''} options={OPT.projectPhase} onChange={v => setTypeScope(s => ({ ...s, projectPhase: v as WD['projectPhase'] }))} />
          <ESelect label="Estimated Value" value={typeScope.estimatedValue ?? ''} options={OPT.estimatedValue} onChange={v => setTypeScope(s => ({ ...s, estimatedValue: v as WD['estimatedValue'] }))} />
          <EMulti label="Scope Items" value={typeScope.projectScope ?? []} options={OPT.projectScope} onChange={v => setTypeScope(s => ({ ...s, projectScope: v as WD['projectScope'] }))} />
        </>) : (<>
          <EField label="Project Type" value={String(wd.projectType ?? '').replace(/_/g, ' ')} />
          <EField label="Industry" value={String(wd.industry ?? '').replace(/_/g, ' ')} />
          <EField label="Phase" value={String(wd.projectPhase ?? '').replace(/_/g, ' ')} />
          <EField label="Estimated Value" value={String(wd.estimatedValue ?? '').replace(/_/g, ' ')} />
          <EField label="Scope" value={(wd.projectScope ?? []).map(s => s.replace(/_/g, ' ')).join(', ')} />
        </>)}
      </EditSection>

      {/* ── System & Technology ── */}
      <EditSection title="System & Technology"
        onSave={() => saveSection(pick(techState, techFields), pick(wd, techFields))}
        onCancel={() => setTechState({ ...wd })}>
        {(editing) => editing ? (<>
          <EMulti label="PLC Platforms" value={techState.plcPlatforms ?? []} options={OPT.plcPlatforms} onChange={v => setTechState(s => ({ ...s, plcPlatforms: v as WD['plcPlatforms'] }))} />
          <EMulti label="SCADA / HMI" value={techState.scadaPlatforms ?? []} options={OPT.scadaPlatforms} onChange={v => setTechState(s => ({ ...s, scadaPlatforms: v as WD['scadaPlatforms'] }))} />
          <EMulti label="Protocols" value={techState.communicationProtocols ?? []} options={OPT.communicationProtocols} onChange={v => setTechState(s => ({ ...s, communicationProtocols: v as WD['communicationProtocols'] }))} />
          <EMulti label="Field Instruments" value={techState.fieldInstrumentTypes ?? []} options={OPT.fieldInstrumentTypes} onChange={v => setTechState(s => ({ ...s, fieldInstrumentTypes: v as WD['fieldInstrumentTypes'] }))} />
          <ESelect label="I/O Count" value={techState.ioCount ?? ''} options={OPT.ioCount} onChange={v => setTechState(s => ({ ...s, ioCount: v as WD['ioCount'] }))} />
          <ESelect label="Power Voltage" value={techState.powerVoltage ?? ''} options={OPT.powerVoltage} onChange={v => setTechState(s => ({ ...s, powerVoltage: v as WD['powerVoltage'] }))} />
          <EBool label="Control Panel Required?" value={techState.controlPanelRequired ?? null} onChange={v => setTechState(s => ({ ...s, controlPanelRequired: v }))} />
          {techState.controlPanelRequired && (
            <EInput label="Number of Panels" value={String(techState.numberOfPanels ?? '')} onChange={v => setTechState(s => ({ ...s, numberOfPanels: Number(v) || '' }))} />
          )}
        </>) : (<>
          <EField label="PLC Platforms" value={(wd.plcPlatforms ?? []).map(s => s.replace(/_/g, ' ')).join(', ')} />
          <EField label="SCADA / HMI" value={(wd.scadaPlatforms ?? []).map(s => s.replace(/_/g, ' ')).join(', ')} />
          <EField label="Protocols" value={(wd.communicationProtocols ?? []).map(s => s.replace(/_/g, ' ')).join(', ')} />
          <EField label="I/O Count" value={String(wd.ioCount ?? '').replace(/_/g, ' ')} />
          <EField label="Power Voltage" value={String(wd.powerVoltage ?? '')} />
          <EField label="Control Panel" value={wd.controlPanelRequired === true ? `Yes — ${wd.numberOfPanels || '?'} panel(s)` : wd.controlPanelRequired === false ? 'No' : ''} />
        </>)}
      </EditSection>

      {/* ── Safety & Hazardous ── */}
      <EditSection title="Safety & Hazardous"
        onSave={() => saveSection(pick(safetyState, safetyFields), pick(wd, safetyFields))}
        onCancel={() => setSafetyState({ ...wd })}>
        {(editing) => editing ? (<>
          <ESelect label="Safety Classification" value={safetyState.safetyClassification ?? ''} options={OPT.safetyClassification} onChange={v => setSafetyState(s => ({ ...s, safetyClassification: v as WD['safetyClassification'] }))} />
          {(safetyState.safetyClassification === 'sis_sil' || safetyState.safetyClassification === 'both') && (
            <ESelect label="SIL Target" value={safetyState.silTarget ?? ''} options={OPT.silTarget} onChange={v => setSafetyState(s => ({ ...s, silTarget: v as WD['silTarget'] }))} />
          )}
          <EMulti label="Safety Standards" value={safetyState.safetyStandards ?? []} options={OPT.safetyStandards} onChange={v => setSafetyState(s => ({ ...s, safetyStandards: v as WD['safetyStandards'] }))} />
          <EBool label="Hazardous Area?" value={safetyState.hazardousAreaPresent ?? null} onChange={v => setSafetyState(s => ({ ...s, hazardousAreaPresent: v }))} />
          {safetyState.hazardousAreaPresent && (
            <EMulti label="Hazardous Classification" value={safetyState.hazardousAreaClassification ?? []} options={OPT.hazardousAreaClassification} onChange={v => setSafetyState(s => ({ ...s, hazardousAreaClassification: v as WD['hazardousAreaClassification'] }))} />
          )}
          <EBool label="ATEX Required?" value={safetyState.atexRequired ?? null} onChange={v => setSafetyState(s => ({ ...s, atexRequired: v }))} />
          <EBool label="Fire & Gas Detection?" value={safetyState.fireGasDetection ?? null} onChange={v => setSafetyState(s => ({ ...s, fireGasDetection: v }))} />
          <EBool label="ESD Required?" value={safetyState.esdRequired ?? null} onChange={v => setSafetyState(s => ({ ...s, esdRequired: v }))} />
          <EBool label="FSA Required?" value={safetyState.fsaRequired ?? null} onChange={v => setSafetyState(s => ({ ...s, fsaRequired: v }))} />
        </>) : (<>
          <EField label="Safety Classification" value={String(wd.safetyClassification ?? '').replace(/_/g, ' ')} />
          <EField label="SIL Target" value={wd.silTarget ?? ''} />
          <EField label="Hazardous Area" value={wd.hazardousAreaPresent === true ? 'Yes' : wd.hazardousAreaPresent === false ? 'No' : ''} />
          <EField label="ESD Required" value={wd.esdRequired === true ? 'Yes' : wd.esdRequired === false ? 'No' : ''} />
          <EField label="Fire & Gas" value={wd.fireGasDetection === true ? 'Yes' : wd.fireGasDetection === false ? 'No' : ''} />
          <EField label="ATEX" value={wd.atexRequired === true ? 'Yes' : wd.atexRequired === false ? 'No' : ''} />
        </>)}
      </EditSection>

      {/* ── Process & Operations ── */}
      <EditSection title="Process & Operations"
        onSave={() => saveSection(pick(opsState, opsFields), pick(wd, opsFields))}
        onCancel={() => setOpsState({ ...wd })}>
        {(editing) => editing ? (<>
          <EMulti label="Operating Modes" value={opsState.operatingModes ?? []} options={OPT.operatingModes} onChange={v => setOpsState(s => ({ ...s, operatingModes: v as WD['operatingModes'] }))} />
          <EBool label="Interlocks Required?" value={opsState.interlocksRequired ?? null} onChange={v => setOpsState(s => ({ ...s, interlocksRequired: v }))} />
          {opsState.interlocksRequired && (
            <EInput label="Interlocks Description" value={opsState.interlocksDescription ?? ''} onChange={v => setOpsState(s => ({ ...s, interlocksDescription: v }))} multiline />
          )}
          <EBool label="Alarm Management?" value={opsState.alarmManagement ?? null} onChange={v => setOpsState(s => ({ ...s, alarmManagement: v }))} />
          {opsState.alarmManagement && (
            <ESelect label="Alarm Standard" value={opsState.alarmStandard ?? ''} options={OPT.alarmStandard} onChange={v => setOpsState(s => ({ ...s, alarmStandard: v as WD['alarmStandard'] }))} />
          )}
          <EBool label="SMS Alarms?" value={opsState.smsAlarms ?? null} onChange={v => setOpsState(s => ({ ...s, smsAlarms: v }))} />
          <EBool label="Warnings?" value={opsState.warningsEnabled ?? null} onChange={v => setOpsState(s => ({ ...s, warningsEnabled: v }))} />
          <EBool label="Trends / Historian?" value={opsState.trendsHistorian ?? null} onChange={v => setOpsState(s => ({ ...s, trendsHistorian: v }))} />
          <EBool label="Energy Management?" value={opsState.energyManagement ?? null} onChange={v => setOpsState(s => ({ ...s, energyManagement: v }))} />
          <EBool label="Regulatory Control?" value={opsState.regulatoryControl ?? null} onChange={v => setOpsState(s => ({ ...s, regulatoryControl: v }))} />
        </>) : (<>
          <EField label="Operating Modes" value={(wd.operatingModes ?? []).map(s => s.replace(/_/g, ' ')).join(', ')} />
          <EField label="Interlocks" value={wd.interlocksRequired === true ? 'Yes' : wd.interlocksRequired === false ? 'No' : ''} />
          <EField label="Alarm Management" value={wd.alarmManagement === true ? `Yes — ${String(wd.alarmStandard ?? '').replace(/_/g, ' ')}` : wd.alarmManagement === false ? 'No' : ''} />
          <EField label="Trends / Historian" value={wd.trendsHistorian === true ? 'Yes' : wd.trendsHistorian === false ? 'No' : ''} />
        </>)}
      </EditSection>

      {/* ── Testing & Commissioning ── */}
      <EditSection title="Testing & Commissioning"
        onSave={() => saveSection(pick(testState, testFields), pick(wd, testFields))}
        onCancel={() => setTestState({ ...wd })}>
        {(editing) => editing ? (<>
          <EBool label="FAT Required?" value={testState.fatRequired ?? null} onChange={v => setTestState(s => ({ ...s, fatRequired: v }))} />
          {testState.fatRequired && (
            <EInput label="FAT Location" value={testState.fatLocation ?? ''} onChange={v => setTestState(s => ({ ...s, fatLocation: v }))} />
          )}
          <EBool label="SAT Required?" value={testState.satRequired ?? null} onChange={v => setTestState(s => ({ ...s, satRequired: v }))} />
          <EBool label="Loop Checks?" value={testState.loopChecks ?? null} onChange={v => setTestState(s => ({ ...s, loopChecks: v }))} />
          <EBool label="Commissioning Assistance?" value={testState.commissioningAssistance ?? null} onChange={v => setTestState(s => ({ ...s, commissioningAssistance: v }))} />
          <EBool label="Performance Testing?" value={testState.performanceTesting ?? null} onChange={v => setTestState(s => ({ ...s, performanceTesting: v }))} />
          <EBool label="Third-Party Witness?" value={testState.thirdPartyWitness ?? null} onChange={v => setTestState(s => ({ ...s, thirdPartyWitness: v }))} />
          <ESelect label="HAZOP Status" value={testState.hazopStatus ?? ''} options={OPT.hazopStatus} onChange={v => setTestState(s => ({ ...s, hazopStatus: v as WD['hazopStatus'] }))} />
          <EBool label="O&M Manual?" value={testState.omManualRequired ?? null} onChange={v => setTestState(s => ({ ...s, omManualRequired: v }))} />
          <EBool label="Training Required?" value={testState.trainingRequired ?? null} onChange={v => setTestState(s => ({ ...s, trainingRequired: v }))} />
          {testState.trainingRequired && (
            <EMulti label="Training Types" value={testState.trainingTypes ?? []} options={OPT.trainingTypes} onChange={v => setTestState(s => ({ ...s, trainingTypes: v as WD['trainingTypes'] }))} />
          )}
        </>) : (<>
          <EField label="FAT" value={wd.fatRequired === true ? `Yes — ${wd.fatLocation || 'TBD'}` : wd.fatRequired === false ? 'No' : ''} />
          <EField label="SAT" value={wd.satRequired === true ? 'Yes' : wd.satRequired === false ? 'No' : ''} />
          <EField label="Loop Checks" value={wd.loopChecks === true ? 'Yes' : wd.loopChecks === false ? 'No' : ''} />
          <EField label="HAZOP Status" value={String(wd.hazopStatus ?? '').replace(/_/g, ' ')} />
          <EField label="Training" value={wd.trainingRequired === true ? (wd.trainingTypes ?? []).map(t => t.replace(/_/g, ' ')).join(', ') || 'Yes' : wd.trainingRequired === false ? 'No' : ''} />
        </>)}
      </EditSection>

      {/* ── Deliverables & Standards ── */}
      <EditSection title="Deliverables & Standards"
        onSave={() => saveSection(pick(delivState, delivFields), pick(wd, delivFields))}
        onCancel={() => setDelivState({ ...wd })}>
        {(editing) => editing ? (<>
          <EMulti label="Doc Standards" value={delivState.documentationStandards ?? []} options={OPT.documentationStandards} onChange={v => setDelivState(s => ({ ...s, documentationStandards: v as WD['documentationStandards'] }))} />
          <ESelect label="Drawing Standard" value={delivState.drawingStandard ?? ''} options={OPT.drawingStandard} onChange={v => setDelivState(s => ({ ...s, drawingStandard: v as WD['drawingStandard'] }))} />
          <EMulti label="Formats" value={delivState.deliverableFormats ?? []} options={OPT.deliverableFormats} onChange={v => setDelivState(s => ({ ...s, deliverableFormats: v as WD['deliverableFormats'] }))} />
          <ESelect label="Language" value={delivState.language ?? ''} options={OPT.language} onChange={v => setDelivState(s => ({ ...s, language: v as WD['language'] }))} />
          <ESelect label="Units" value={delivState.units ?? ''} options={OPT.units} onChange={v => setDelivState(s => ({ ...s, units: v as WD['units'] }))} />
          <ESelect label="Revision Control" value={delivState.revisionControl ?? ''} options={OPT.revisionControl} onChange={v => setDelivState(s => ({ ...s, revisionControl: v as WD['revisionControl'] }))} />
          <div>
            <label style={EDIT_LABEL}>Target Date</label>
            <input type="date" value={delivState.targetCompletionDate ?? ''} onChange={e => setDelivState(s => ({ ...s, targetCompletionDate: e.target.value }))} style={EDIT_INPUT} />
          </div>
          <EInput label="Special Requirements" value={delivState.specialRequirements ?? ''} onChange={v => setDelivState(s => ({ ...s, specialRequirements: v }))} multiline />
        </>) : (<>
          <EField label="Formats" value={(wd.deliverableFormats ?? []).join(', ').toUpperCase()} />
          <EField label="Language" value={String(wd.language ?? '')} />
          <EField label="Units" value={String(wd.units ?? '').replace(/_/g, ' ')} />
          <EField label="Target Date" value={wd.targetCompletionDate ? new Date(wd.targetCompletionDate).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) : ''} />
          {wd.specialRequirements && <EField label="Special Requirements" value={wd.specialRequirements} />}
        </>)}
      </EditSection>

    </div>
  );
}

// ── Main ProjectDetailPage ────────────────────────────────────────────────────

type Tab = 'documents' | 'info';

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  // Server data — fetched once + auto-revalidated by React Query.
  const { data: serverData, isPending: isLoadingProject } = useProject(projectId ?? null);
  const updateProjectMutation = useUpdateProject();
  const saveDocumentMutation  = useSaveDocument();

  const [project, setProject]               = useState<Project | null>(null);
  const [documents, setDocuments]           = useState<ProjectDocument[]>([]);
  const [activeTab, setActiveTab]           = useState<Tab>('documents');
  const [pdfViewerDoc, setPdfViewerDoc]     = useState<ProjectDocument | null>(null);
  const [showBulkDownload, setShowBulkDownload] = useState(false);
  const [regeneratingIds, setRegeneratingIds] = useState<Set<string>>(new Set());
  const [isRegeneratingAll, setIsRegeneratingAll] = useState(false);
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(new Set());
  const { data: companyProfile = DEFAULT_COMPANY_PROFILE } = useCompanyProfile();

  // Seed local state from server data, and re-sync whenever it refetches.
  useEffect(() => {
    if (!serverData) return;
    setProject(serverData.project);
    setDocuments(serverData.documents);
  }, [serverData]);

  // ── Persist helpers — local state updates AND a background mutation to
  // Supabase. The mutation invalidates the React Query cache on success so
  // the next refetch carries the latest data.
  const updateProjectInStorage = useCallback((updated: Project) => {
    updateProjectMutation.mutate({ id: updated.id, patch: updated });
  }, [updateProjectMutation]);

  const updateDocInStorage = useCallback((doc: ProjectDocument) => {
    if (!doc.projectId) return;
    saveDocumentMutation.mutate({ projectId: doc.projectId, doc });
  }, [saveDocumentMutation]);

  // Opens the PDF viewer modal (View button)
  const handleView = useCallback((doc: ProjectDocument) => {
    setPdfViewerDoc(doc);
  }, []);

  // Direct PDF download (Download button)
  const handleDownloadPdf = useCallback(async (doc: ProjectDocument) => {
    if (!project) return;
    await exportDocumentAsPdf(doc, project, companyProfile);
  }, [project, companyProfile]);

  // Excel download — IO_LIST only
  const handleDownloadExcel = useCallback((doc: ProjectDocument) => {
    const data = parseIoListJson(doc.content);
    if (!data) {
      // Surface an error without crashing: the button will show red via xlError state
      throw new Error('Could not parse IO List JSON from document content.');
    }
    const tag   = (project?.referenceTag?.trim() || project?.name?.trim() || 'IO_LIST').replace(/[<>:"/\\|?*\r\n]/g, '-');
    const date  = (doc.generatedAt ?? doc.createdAt ?? new Date().toISOString()).slice(0, 10);
    const fileName = `${tag} - IO Points List v${doc.version ?? 1} ${date}.xlsx`;
    downloadIoListExcel(data, fileName);
  }, [project]);

  const handleRegenerate = useCallback(async (doc: ProjectDocument) => {
    if (!project || regeneratingIds.has(doc.id)) return;

    setRegeneratingIds((prev) => new Set(prev).add(doc.id));

    // Mark as generating in UI
    setDocuments((prev) =>
      prev.map((d) => (d.id === doc.id ? { ...d, status: 'generating' as const } : d)),
    );

    try {
      const currentProject = project;
      if (!currentProject) return;
      const newDoc = await (generateDocument as (
        projectId: string,
        documentType: OutputDocumentType,
        projectData: Partial<import('../../types/project-studio').ProjectWizardData>,
      ) => Promise<ProjectDocument>)(
        currentProject.id,
        doc.documentType,
        currentProject.wizardData,
      );

      // Preserve same id for list stability
      const updatedDoc: ProjectDocument = { ...newDoc, id: doc.id };
      updateDocInStorage(updatedDoc);
      setDocuments((prev) => prev.map((d) => (d.id === doc.id ? updatedDoc : d)));

      // Clear the fields that this doc cared about from wizardDataChanges
      if (project.wizardDataChanges) {
        const affected = DOC_AFFECTED_FIELDS[doc.documentType] ?? [];
        const remaining = { ...project.wizardDataChanges };
        for (const f of affected) delete remaining[f as string];
        const clearedProject: Project = {
          ...project, wizardDataChanges: remaining,
        };
        updateProjectInStorage(clearedProject);
        setProject(clearedProject);
      }
    } catch {
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, status: 'error' as const } : d)),
      );
    } finally {
      setRegeneratingIds((prev) => {
        const next = new Set(prev);
        next.delete(doc.id);
        return next;
      });
    }

    // Update project's updatedAt
    if (project) {
      const updated: Project = { ...project, updatedAt: new Date().toISOString() };
      updateProjectInStorage(updated);
      setProject(updated);
    }
  }, [project, regeneratingIds]);

  const completeDocs = documents.filter((d) => d.status === 'complete');

  // Docs that show a warning banner when relevant fields changed after generation
  const needsRegenerationDocs = documents.filter((doc) => {
    if (doc.status !== 'complete') return false;
    if (!project) return false;
    return isDocAffectedByFieldChange(doc, project);
  });

  const handleRegenerateAll = useCallback(async () => {
    if (!project || isRegeneratingAll || needsRegenerationDocs.length === 0) return;
    setIsRegeneratingAll(true);
    for (const doc of needsRegenerationDocs) {
      if (regeneratingIds.has(doc.id)) continue;
      setRegeneratingIds((prev) => new Set(prev).add(doc.id));
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, status: 'generating' as const } : d)),
      );
      try {
        const newDoc = await (generateDocument as (
          projectId: string,
          documentType: OutputDocumentType,
          projectData: Partial<import('../../types/project-studio').ProjectWizardData>,
        ) => Promise<ProjectDocument>)(
          project.id,
          doc.documentType,
          project.wizardData,
        );
        const updatedDoc: ProjectDocument = { ...newDoc, id: doc.id };
        updateDocInStorage(updatedDoc);
        setDocuments((prev) => prev.map((d) => (d.id === doc.id ? updatedDoc : d)));

        // Clear the fields that this doc cared about from wizardDataChanges
        if (project.wizardDataChanges) {
          const affected = DOC_AFFECTED_FIELDS[doc.documentType] ?? [];
          const remaining = { ...project.wizardDataChanges };
          for (const f of affected) delete remaining[f as string];
          const clearedProject: Project = {
            ...project, wizardDataChanges: remaining,
          };
          updateProjectInStorage(clearedProject);
          setProject(clearedProject);
        }
      } catch {
        setDocuments((prev) =>
          prev.map((d) => (d.id === doc.id ? { ...d, status: 'error' as const } : d)),
        );
      } finally {
        setRegeneratingIds((prev) => { const next = new Set(prev); next.delete(doc.id); return next; });
      }
    }
    setIsRegeneratingAll(false);
  }, [project, isRegeneratingAll, needsRegenerationDocs, regeneratingIds]);

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedDocIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    const allIds = new Set(completeDocs.map((d) => d.id));
    setSelectedDocIds((prev) =>
      prev.size === allIds.size && [...allIds].every((id) => prev.has(id))
        ? new Set() // deselect all
        : allIds    // select all
    );
  }, [completeDocs]);

  // Opens bulk PDF download dialog
  const handleDownloadSelected = useCallback(() => {
    const toDownload = documents.filter((d) => selectedDocIds.has(d.id) && d.status === 'complete');
    if (!toDownload.length) return;
    setShowBulkDownload(true);
  }, [documents, selectedDocIds]);

  // Show a spinner while the query is still fetching, so the user doesn't
  // see a brief "Project Not Found" flash before the data arrives.
  if (!project && (isLoadingProject || serverData === undefined)) {
    return (
      <div className="h-[calc(100vh-70px)] flex flex-col px-6 py-6 overflow-hidden">
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => navigate('/project-studio')}
            className="w-8 h-8 flex items-center justify-center rounded-full"
            style={{
              background: 'var(--rover-glass)',
              border: '1px solid var(--rover-glass-border)',
              color: 'var(--rover-text-secondary)',
              cursor: 'pointer',
              outline: 'none',
            }}
          >
            <ArrowLeft size={14} />
          </button>
          <h1 className="text-[20px] font-semibold" style={{ color: 'var(--rover-text)' }}>
            Loading Project…
          </h1>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <div
            className="rounded-2xl px-8 py-10 text-center max-w-sm w-full flex flex-col items-center gap-3"
            style={glassCardStyle}
          >
            <Loader2 size={28} color="#ff6b35" className="animate-spin" />
            <p className="text-[13px]" style={{ color: 'var(--rover-text-secondary)' }}>
              Fetching project details…
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="h-[calc(100vh-70px)] flex flex-col px-6 py-6 overflow-hidden">
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => navigate('/project-studio')}
            className="w-8 h-8 flex items-center justify-center rounded-full"
            style={{
              background: 'var(--rover-glass)',
              border: '1px solid var(--rover-glass-border)',
              color: 'var(--rover-text-secondary)',
              cursor: 'pointer',
              outline: 'none',
            }}
          >
            <ArrowLeft size={14} />
          </button>
          <h1 className="text-[20px] font-semibold" style={{ color: 'var(--rover-text)' }}>
            Project Not Found
          </h1>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <div
            className="rounded-2xl px-8 py-10 text-center max-w-sm w-full"
            style={glassCardStyle}
          >
            <AlertCircle size={32} color="#ff453a" style={{ margin: '0 auto 12px' }} />
            <p className="text-[13px]" style={{ color: 'var(--rover-text-secondary)' }}>
              Project <code style={{ fontFamily: 'monospace' }}>{projectId}</code> could not be found.
            </p>
            <Link
              to="/project-studio"
              style={{ display: 'inline-block', marginTop: '16px', color: '#ff6b35', fontSize: '13px' }}
            >
              ← Back to Project Studio
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        style={{
          height: 'calc(100vh - 70px)',
          display: 'flex',
          flexDirection: 'column',
          padding: '24px',
          overflow: 'hidden',
          gap: '20px',
        }}
      >
        {/* ── Breadcrumb ── */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <Link
            to="/project-studio"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              color: 'var(--rover-text-secondary)',
              fontSize: '13px',
              textDecoration: 'none',
              transition: 'color 0.15s',
            }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLAnchorElement).style.color = 'var(--rover-text)')}
            onMouseLeave={(e) => ((e.currentTarget as HTMLAnchorElement).style.color = 'var(--rover-text-secondary)')}
          >
            <ArrowLeft size={14} />
            Project Studio
          </Link>
          <span style={{ color: 'var(--rover-text-tertiary)', fontSize: '13px' }}>/</span>
          <span style={{ fontSize: '13px', color: 'var(--rover-text)', fontWeight: 500 }}>
            {project.name}
          </span>
        </div>

        {/* ── Project header ── */}
        <div
          style={{
            ...glassCardStyle,
            borderRadius: '16px',
            padding: '20px 24px',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h1
                  style={{
                    fontSize: '20px',
                    fontWeight: 700,
                    color: 'var(--rover-text)',
                    margin: 0,
                    letterSpacing: '-0.02em',
                  }}
                >
                  {project.name}
                </h1>
                <StatusBadge status={project.status} />
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '16px',
                  marginTop: '8px',
                }}
              >
                {project.clientName && (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '12px',
                      color: 'var(--rover-text-secondary)',
                    }}
                  >
                    <Building2 size={12} />
                    {project.clientName}
                  </span>
                )}
                {project.location && (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '12px',
                      color: 'var(--rover-text-secondary)',
                    }}
                  >
                    <MapPin size={12} />
                    {project.location}
                  </span>
                )}
                {project.referenceTag && (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '12px',
                      color: '#ff6b35',
                    }}
                  >
                    <Tag size={12} />
                    {project.referenceTag}
                  </span>
                )}
                <span
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '12px',
                    color: 'var(--rover-text-tertiary)',
                  }}
                >
                  <Calendar size={12} />
                  Created {new Date(project.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              </div>
            </div>

            {/* Stats */}
            <div style={{ display: 'flex', gap: '16px' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '20px', fontWeight: 700, color: '#ff6b35' }}>
                  {documents.length}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--rover-text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Generated
                </div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--rover-text-secondary)' }}>
                  {project.totalUnlocked}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--rover-text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Unlocked
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── Tab navigation ── */}
        <div
          style={{
            display: 'flex',
            gap: '4px',
            flexShrink: 0,
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            paddingBottom: '0',
          }}
        >
          {(['documents', 'info'] as Tab[]).map((tab) => {
            const icons: Record<Tab, React.ReactNode> = {
              documents: <FileText size={14} />,
              info: <Info size={14} />,
            };
            const labels: Record<Tab, string> = {
              documents: 'Documents',
              info: 'Project Info',
            };
            const isActive = activeTab === tab;
            return (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '10px 16px',
                  borderRadius: '8px 8px 0 0',
                  border: 'none',
                  borderBottom: isActive ? '2px solid #ff6b35' : '2px solid transparent',
                  background: isActive ? 'rgba(255,107,53,0.06)' : 'transparent',
                  color: isActive ? '#ff6b35' : 'var(--rover-text-secondary)',
                  fontSize: '13px',
                  fontWeight: isActive ? 600 : 400,
                  cursor: 'pointer',
                  outline: 'none',
                  transition: 'all 0.15s',
                }}
              >
                {icons[tab]}
                {labels[tab]}
              </button>
            );
          })}
        </div>

        {/* ── Tab content ── */}
        <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
          {activeTab === 'documents' && (
            documents.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '200px', gap: '12px' }}>
                <FileText size={32} color="var(--rover-text-tertiary)" />
                <p style={{ fontSize: '14px', color: 'var(--rover-text-secondary)', textAlign: 'center' }}>
                  No documents generated yet.
                </p>
                <p style={{ fontSize: '12px', color: 'var(--rover-text-tertiary)', textAlign: 'center' }}>
                  Open the project wizard to generate documents.
                </p>
              </div>
            ) : (
              <>
                {/* ── Bulk download toolbar ── */}
                {completeDocs.length > 0 && (
                  <div style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    gap: '12px', marginBottom: '14px',
                    padding: '10px 14px', borderRadius: '12px',
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.07)',
                  }}>
                    <button onClick={handleSelectAll} style={{
                      display: 'flex', alignItems: 'center', gap: '6px',
                      background: 'none', border: 'none', cursor: 'pointer',
                      color: selectedDocIds.size > 0 ? '#ff6b35' : 'var(--rover-text-secondary)',
                      fontSize: '12px', fontWeight: 500, padding: 0,
                    }}>
                      {selectedDocIds.size === completeDocs.length && completeDocs.length > 0
                        ? <CheckSquare size={14} /> : <Square size={14} />}
                      {selectedDocIds.size > 0
                        ? `${selectedDocIds.size} selected`
                        : `Select all (${completeDocs.length})`}
                    </button>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      {selectedDocIds.size > 0 && (
                        <button onClick={() => setSelectedDocIds(new Set())} style={{
                          background: 'none', border: 'none', cursor: 'pointer',
                          color: 'var(--rover-text-tertiary)', fontSize: '11px', padding: 0,
                        }}>
                          Clear
                        </button>
                      )}
                      {needsRegenerationDocs.length > 1 && (
                        <button
                          onClick={handleRegenerateAll}
                          disabled={isRegeneratingAll}
                          style={{
                            display: 'flex', alignItems: 'center', gap: '6px',
                            padding: '7px 14px', borderRadius: '8px',
                            border: '1px solid rgba(255,159,10,0.35)',
                            background: isRegeneratingAll ? 'rgba(255,255,255,0.04)' : 'rgba(255,159,10,0.10)',
                            color: isRegeneratingAll ? 'var(--rover-text-tertiary)' : '#ff9f0a',
                            fontSize: '12px', fontWeight: 600,
                            cursor: isRegeneratingAll ? 'not-allowed' : 'pointer',
                            outline: 'none', transition: 'all 0.15s',
                          }}
                        >
                          <RefreshCw size={13} style={isRegeneratingAll ? { animation: 'spin 1s linear infinite' } : {}} />
                          {isRegeneratingAll ? 'Regenerating…' : `Regenerate All (${needsRegenerationDocs.length})`}
                        </button>
                      )}
                      {selectedDocIds.size > 1 && (
                        <button
                          onClick={handleDownloadSelected}
                          style={{
                            display: 'flex', alignItems: 'center', gap: '6px',
                            padding: '7px 16px', borderRadius: '8px',
                            border: '1px solid rgba(255,107,53,0.35)',
                            background: 'rgba(255,107,53,0.12)',
                            color: '#ff6b35',
                            fontSize: '12px', fontWeight: 600,
                            cursor: 'pointer',
                            outline: 'none', transition: 'all 0.15s',
                          }}
                        >
                          <FileDown size={13} />
                          {`Export PDF (${selectedDocIds.size})`}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
                  gap: '12px', paddingBottom: '20px',
                }}>
                  {documents.map((doc) => (
                    <DocCard
                      key={doc.id}
                      doc={doc}
                      project={project}
                      isSelected={selectedDocIds.has(doc.id)}
                      onToggleSelect={handleToggleSelect}
                      onView={handleView}
                      onDownloadPdf={handleDownloadPdf}
                      onDownloadExcel={doc.documentType === 'IO_LIST' ? handleDownloadExcel : undefined}
                      onRegenerate={handleRegenerate}
                      isRegenerating={regeneratingIds.has(doc.id)}
                    />
                  ))}
                </div>
              </>
            )
          )}

          {activeTab === 'info' && (
            <InfoTab
              project={project}
              onSave={(updatedProject) => {
                updateProjectInStorage(updatedProject);
                setProject(updatedProject);
              }}
            />
          )}
        </div>
      </div>

      {/* PDF viewer modal */}
      {pdfViewerDoc && project && (
        <PdfViewerModal
          doc={pdfViewerDoc}
          project={project}
          cp={companyProfile}
          onClose={() => setPdfViewerDoc(null)}
        />
      )}

      {/* Bulk PDF download dialog */}
      {showBulkDownload && project && (
        <BulkPdfDownloadDialog
          docs={documents.filter((d) => selectedDocIds.has(d.id) && d.status === 'complete')}
          project={project}
          cp={companyProfile}
          onClose={() => setShowBulkDownload(false)}
        />
      )}

      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </>
  );
}
