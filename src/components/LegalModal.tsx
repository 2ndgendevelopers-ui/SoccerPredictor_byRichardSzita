import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Scale,
  AlertTriangle,
  ShieldCheck,
  Lock,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import {
  LEGAL_DOCUMENTS,
  LEGAL_VERSION,
  type LegalDocId,
} from '../data/legalDocuments';

export interface LegalConsentRecord {
  acceptedAt: string;
  version: string;
  jurisdiction: 'ZM';
}

const DOC_ICONS: Record<LegalDocId, React.ComponentType<{ className?: string }>> = {
  terms: Scale,
  disclaimer: AlertTriangle,
  privacy: Lock,
  responsible: ShieldCheck,
};

interface LegalModalProps {
  isOpen: boolean;
  activeDoc: LegalDocId;
  onSelectDoc: (doc: LegalDocId) => void;
  onClose: () => void;
  consentRecord: LegalConsentRecord | null;
  onAcceptConsent?: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  isOpen,
  activeDoc,
  onSelectDoc,
  onClose,
  consentRecord,
  onAcceptConsent,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const doc =
    LEGAL_DOCUMENTS.find(d => d.id === activeDoc) || LEGAL_DOCUMENTS[0];
  const ActiveIcon = DOC_ICONS[doc.id];

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#111214]/60 backdrop-blur-sm p-0 sm:p-4 animate-flat-reveal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[92vh] sm:max-h-[88vh] bg-white border border-[#DCE1EA] rounded-t-[28px] sm:rounded-[28px] shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 pt-5 pb-3.5 border-b border-[#ECEEF2] bg-[#F8FAFC] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#111214] text-[#D6FA3B] flex items-center justify-center shrink-0">
              <ActiveIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="legal-modal-title"
                  className="font-sport text-lg sm:text-xl font-extrabold text-[#111214] tracking-tight"
                >
                  {doc.title}
                </h2>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#111214] text-[#D6FA3B] text-[10px] font-bold tracking-wide uppercase">
                  Republic of Zambia
                </span>
              </div>
              <p className="text-xs text-[#6B7280] mt-0.5">
                {doc.subtitle} · Effective {doc.effectiveDate}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal documents"
            className="w-9 h-9 rounded-full bg-white border border-[#DCE1EA] text-[#111214] hover:bg-[#111214] hover:text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Document Switcher Tabs */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-[#ECEEF2] bg-white flex items-center gap-1.5 overflow-x-auto">
          {LEGAL_DOCUMENTS.map(item => {
            const Icon = DOC_ICONS[item.id];
            const isSelected = item.id === doc.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectDoc(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                  isSelected
                    ? 'bg-[#111214] text-[#D6FA3B] shadow-xs'
                    : 'bg-[#F3F4F6] text-[#4B5563] hover:bg-[#E5E7EB] hover:text-[#111214]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.tabLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Legal Content */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-[#1F2937]">
          {/* Plain-English Callout */}
          <div className="rounded-2xl bg-[#F8FAFC] border border-[#DCE1EA] p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[#111214]">
              <FileText className="w-3.5 h-3.5" />
              <span>Plain-English Summary</span>
            </div>
            <p className="text-xs sm:text-[13px] leading-relaxed text-[#374151]">
              {doc.plainSummary}
            </p>
          </div>

          {/* Numbered Legal Clauses */}
          <div className="space-y-5">
            {doc.sections.map(section => (
              <section key={section.heading} className="space-y-2">
                <h3 className="font-sport text-sm sm:text-base font-extrabold text-[#111214]">
                  {section.heading}
                </h3>
                {section.paragraphs.map((p, idx) => (
                  <p
                    key={idx}
                    className="text-xs sm:text-[13px] leading-relaxed text-[#4B5563]"
                  >
                    {p}
                  </p>
                ))}
                {section.bullets && section.bullets.length > 0 && (
                  <ul className="space-y-1.5 pl-4 list-disc text-xs sm:text-[13px] leading-relaxed text-[#4B5563]">
                    {section.bullets.map((b, bIdx) => (
                      <li key={bIdx}>{b}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3.5 border-t border-[#ECEEF2] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
          {consentRecord && consentRecord.version === LEGAL_VERSION ? (
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#059669]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Accepted ({new Date(consentRecord.acceptedAt).toLocaleDateString()}) · 18+ Own-Risk Notice Active
              </span>
            </div>
          ) : (
            <div className="text-[11px] text-[#6B7280]">
              Version {LEGAL_VERSION} · Analytics Only (Not a Bookmaker)
            </div>
          )}

          <div className="flex items-center gap-2 ml-auto">
            {!consentRecord && onAcceptConsent ? (
              <button
                type="button"
                onClick={() => {
                  onAcceptConsent();
                  onClose();
                }}
                className="flat-press px-4 py-2 rounded-full bg-[#111214] text-[#D6FA3B] text-xs font-extrabold cursor-pointer"
              >
                I Am 18+ & Agree (Use at Own Risk)
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="flat-press px-4 py-2 rounded-full bg-[#111214] text-white text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

interface LegalConsentGateProps {
  isOpen: boolean;
  onAccept: () => void;
  onReadDocument: (doc: LegalDocId) => void;
}

export const LegalConsentGate: React.FC<LegalConsentGateProps> = ({
  isOpen,
  onAccept,
  onReadDocument,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#111214]/75 backdrop-blur-sm p-0 sm:p-4 animate-flat-reveal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-gate-title"
    >
      <div className="w-full sm:max-w-lg bg-white border border-[#DCE1EA] rounded-t-[28px] sm:rounded-[28px] shadow-2xl overflow-hidden">
        <div className="px-5 pt-5 pb-4 bg-[#111214] text-white">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#D6FA3B] text-[#111214] text-[10px] font-extrabold uppercase tracking-wider">
              <Scale className="w-3 h-3" />
              <span>Republic of Zambia · 18+ Notice</span>
            </span>
            <span className="text-[11px] text-[#9CA3AF] font-mono">
              {LEGAL_VERSION}
            </span>
          </div>
          <h2
            id="legal-gate-title"
            className="font-sport text-xl font-extrabold tracking-tight text-white"
          >
            Terms, Risk Disclaimer & Own-Risk Agreement
          </h2>
          <p className="text-xs text-[#D1D5DB] mt-1 leading-relaxed">
            Before using <strong className="text-white">kickedge</strong>, please confirm you understand and accept these protections under Zambian law.
          </p>
        </div>

        <div className="p-5 space-y-3.5 text-xs text-[#374151]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong className="text-[#111214]">Analytics Only — Not a Bookmaker:</strong>{' '}
              kickedge does not accept bets, hold money, or guarantee match outcomes. All odds, predictions, AI notes, and ZMW staking plans are informational estimates only.
            </p>
          </div>

          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#111214] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong className="text-[#111214]">100% At Your Own Risk (Zero Creator Liability):</strong>{' '}
              Any decision to stake money with external bookmakers is strictly your own responsibility. To the fullest extent permitted under the laws of the Republic of Zambia, the creator is held harmless and bears zero liability for any losses.
            </p>
          </div>

          <div className="flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#111214] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong className="text-[#111214]">18+ Age & Privacy (Data Protection Act, 2021):</strong>{' '}
              You confirm you are at least 18 years old and consent to local storage (plus optional Google sign-in sync) as set out in our Privacy Policy.
            </p>
          </div>

          <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-[#6B7280] font-medium">Read full policies:</span>
            {LEGAL_DOCUMENTS.map(doc => (
              <button
                key={doc.id}
                type="button"
                onClick={() => onReadDocument(doc.id)}
                className="font-bold text-[#111214] underline underline-offset-2 hover:text-[#4B5563] cursor-pointer"
              >
                {doc.tabLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="px-5 pb-5 pt-2 flex flex-col gap-2">
          <button
            type="button"
            onClick={onAccept}
            className="flat-press w-full py-3 px-4 rounded-2xl bg-[#111214] hover:bg-[#1F2328] text-[#D6FA3B] font-sport text-sm font-extrabold tracking-tight flex items-center justify-center gap-2 cursor-pointer shadow-sm"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>I Confirm I Am 18+ & Use This Site at My Own Risk</span>
          </button>
          <p className="text-[10px] text-center text-[#6B7280]">
            Electronic acceptance valid under the Electronic Communications and Transactions Act No. 4 of 2021 (Zambia).
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
};
