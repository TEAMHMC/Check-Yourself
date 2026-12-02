
import React, { useState, useEffect, useRef } from 'react';
import { Language, AssessmentState, GamePlanData, SCORING_OPTIONS, SDOH_OPTIONS, LIFE_EVENT_OPTIONS, TOOL_OPTIONS } from './types';
import { QUESTIONS, STRINGS, INTERPRETATIONS } from './constants';
import { calculatePHQ9, calculateGAD7 } from './services/scoring';

/**
 * Anonymous, per-install identifier for counting completed screenings once per
 * device. Generated locally, never leaves in raw form: the server HMACs it.
 * Nothing here derives from the device or the person.
 */
const SCREENING_ANON_KEY = 'checkyourself_anon_id';
const getScreeningAnonId = (): string => {
  try {
    let id = localStorage.getItem(SCREENING_ANON_KEY);
    if (!id) {
      id = (crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/-/g, '');
      localStorage.setItem(SCREENING_ANON_KEY, id);
    }
    return id;
  } catch {
    return `eph${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
  }
};

// Canonical empty game plan, every field is required for safe rendering.
// Stale sessionStorage from earlier versions of the app may be missing some of
// these fields, so we always merge into this shape before using restored state.
const EMPTY_GAME_PLAN: GamePlanData = {
  grounding: '',
  tools: [],
  customTools: '',
  checkpoint: '',
  contact1: { name: '', phone: '' },
  contact2: { name: '', phone: '' },
  therapist: { name: '', phone: '' },
  emergency: '988 Suicide & Crisis Lifeline\n1-800-854-7771 LA County ACCESS\n1-888-624-4752 CHIRLA',
  playlist: '',
  creative: '',
  content: '',
  physical: '',
  forward: '',
  message: '',
  smsOptIn: false,
  appOptIn: false,
};

// Defensive sanitizer for restored sessionStorage payloads. Any missing or
// wrong-typed field is filled in from EMPTY_GAME_PLAN so downstream renders
// never crash on undefined property access (e.g. gamePlan.therapist.name).
const sanitizeRestoredState = (raw: any): AssessmentState | null => {
  if (!raw || typeof raw !== 'object') return null;
  const safeContact = (c: any) => ({
    name: typeof c?.name === 'string' ? c.name : '',
    phone: typeof c?.phone === 'string' ? c.phone : '',
  });
  const gp = raw.gamePlan && typeof raw.gamePlan === 'object' ? raw.gamePlan : {};
  return {
    answers: raw.answers && typeof raw.answers === 'object' ? raw.answers : {},
    rootCauses: Array.isArray(raw.rootCauses) ? raw.rootCauses : [],
    lifeEvents: Array.isArray(raw.lifeEvents) ? raw.lifeEvents : [],
    currentStep: typeof raw.currentStep === 'number' ? raw.currentStep : -1,
    section: typeof raw.section === 'string' ? raw.section : 'intro',
    language: raw.language === 'es' ? Language.ES : Language.EN,
    gamePlanStep: typeof raw.gamePlanStep === 'number' ? raw.gamePlanStep : 0,
    gamePlan: {
      ...EMPTY_GAME_PLAN,
      ...gp,
      tools: Array.isArray(gp.tools) ? gp.tools : [],
      contact1: safeContact(gp.contact1),
      contact2: safeContact(gp.contact2),
      therapist: safeContact(gp.therapist),
      grounding: typeof gp.grounding === 'string' ? gp.grounding : '',
      customTools: typeof gp.customTools === 'string' ? gp.customTools : '',
      checkpoint: typeof gp.checkpoint === 'string' ? gp.checkpoint : '',
      emergency: typeof gp.emergency === 'string' ? gp.emergency : EMPTY_GAME_PLAN.emergency,
      playlist: typeof gp.playlist === 'string' ? gp.playlist : '',
      creative: typeof gp.creative === 'string' ? gp.creative : '',
      content: typeof gp.content === 'string' ? gp.content : '',
      physical: typeof gp.physical === 'string' ? gp.physical : '',
      forward: typeof gp.forward === 'string' ? gp.forward : '',
      message: typeof gp.message === 'string' ? gp.message : '',
      smsOptIn: !!gp.smsOptIn,
      appOptIn: !!gp.appOptIn,
    },
  } as AssessmentState;
};

// App-level error boundary. Without this, any render-time exception in the
// game-plan flow (e.g. stale session shape missing a field) blanks the entire
// React tree with no recovery path. The fallback always offers a Start Fresh
// path that wipes sessionStorage so the user is never permanently stuck.
class GamePlanErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Best-effort logging, never block the UI on a network failure.
    try {
      console.error('Check Yourself render error:', error, info);
      fetch('https://hmc-volunteer-portal-172668994130.us-central1.run.app/api/public/check-yourself-aggregate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          error: String(error?.message || error).slice(0, 200),
          type: 'render_error',
          timestamp: new Date().toISOString(),
        }),
      }).catch(() => {});
    } catch {}
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  handleStartFresh = () => {
    try { sessionStorage.removeItem('vibeCheckState'); } catch {}
    try { window.location.reload(); } catch {}
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="bg-[#faf9f6] p-4 md:p-8 flex flex-col items-center justify-center font-['Inter']" style={{ minHeight: '100dvh' }}>
        <div className="w-full max-w-xl bg-white rounded-[3rem] shadow-2xl p-10 md:p-14 text-center flex flex-col items-center border border-stone-100">
          <div className="w-16 h-16 rounded-[1.25rem] flex items-center justify-center mb-8 shadow-lg" style={{ background: 'linear-gradient(135deg, #233dff, #1a2b99)' }}>
            <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4c-.77-1.33-2.69-1.33-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z"></path>
            </svg>
          </div>
          <h1 className="font-display text-4xl md:text-5xl text-stone-900 mb-4 leading-tight tracking-wide">
            We hit a snag building your plan.
          </h1>
          <p className="text-stone-600 font-medium text-base mb-8 max-w-sm leading-relaxed">
            Sorry about that. Please try again, or talk to Sunny if you need support. You can also reach the HMC team at (323) 990-4325.
          </p>
          <div className="w-full space-y-3">
            <button
              onClick={this.handleRetry}
              className="w-full py-4 rounded-full font-bold text-white text-sm uppercase tracking-wide shadow-md hover:shadow-lg transition-all"
              style={{ backgroundColor: '#233dff' }}
            >
              Try Again
            </button>
            <a
              href="https://www.healthmatters.clinic"
              target="_blank"
              rel="noopener noreferrer"
              className="block w-full py-4 rounded-full font-bold text-stone-800 text-sm uppercase tracking-wide bg-white border border-stone-200 hover:bg-stone-50 transition-all"
            >
              Talk to Sunny
            </a>
            <button
              onClick={this.handleStartFresh}
              className="w-full py-3 text-xs font-bold text-stone-500 hover:text-stone-800 uppercase tracking-wide transition-colors"
            >
              Start Fresh
            </button>
          </div>
          <div className="mt-8 pt-6 border-t border-stone-100 w-full">
            <p className="text-[10px] font-bold uppercase tracking-wide text-stone-400 mb-2">
              If you are in crisis right now
            </p>
            <p className="text-sm font-bold text-stone-700">
              <a href="tel:988" className="hover:underline">Call or text 988</a>
              {' '}&middot;{' '}
              <a href="sms:741741&body=HOME" className="hover:underline">Text HOME to 741741</a>
            </p>
          </div>
        </div>
      </div>
    );
  }
}

const BRAND = {
  blue: '#233dff',
  blueDark: '#1a2b99',
  pink: '#FF6F91',
  yellow: '#f9c74f',
  orange: '#ff6e40',
  red: '#e63946',
  black: '#000000',
  white: '#ffffff',
  bg: '#faf9f6'
};

const HMC_SITE_URL = 'https://www.healthmatters.clinic';

// --- ICONS ---
const RestartIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
  </svg>
);

const ShareIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"></path>
  </svg>
);

const DownloadIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"></path>
  </svg>
);

// --- SUB-COMPONENTS ---

const ActionButton: React.FC<{
  onClick?: () => void,
  children: React.ReactNode,
  variant?: 'primary' | 'outline',
  color?: string,
  className?: string,
  icon?: React.ReactNode,
  noDot?: boolean,
  href?: string
}> = ({ onClick, children, variant = 'primary', color = BRAND.blue, className, icon, noDot, href }) => {
  const isPrimary = variant === 'primary';
  // Shared HMC button system (loaded in index.html) supplies the shape, colour
  // and dot, so this matches the buttons on healthmatters.clinic instead of
  // defining its own. `className` still allows per-use overrides, and callers
  // passing a custom `color` keep it via the inline style below.
  const baseClasses = `hmc-btn ${isPrimary ? 'hmc-btn-primary' : 'hmc-btn-secondary'} justify-center ${className || ''}`;

  const inner = (
    <>
      {/* The shared stylesheet draws the dot, so only opt out here. An icon
          takes the dot's place, matching the previous behaviour. */}
      {icon && <span className="flex items-center justify-center flex-shrink-0">{icon}</span>}
      {children}
    </>
  );
  const dotAttr = (noDot || icon) ? { 'data-hmc-dot': 'off' } : {};

  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={baseClasses} {...dotAttr} style={isPrimary && color !== BRAND.blue ? { backgroundColor: color } : {}}>
        {inner}
      </a>
    );
  }

  return (
    <button onClick={onClick} className={baseClasses} {...dotAttr} style={isPrimary && color !== BRAND.blue ? { backgroundColor: color } : {}}>
      {inner}
    </button>
  );
};

const Layout: React.FC<{ children: React.ReactNode, state: AssessmentState, restart: () => void, toggleLanguage: () => void, hideProgress?: boolean }> = ({ children, state, restart, toggleLanguage, hideProgress }) => {
  const progress = ((state.currentStep + 1) / (QUESTIONS.length || 1)) * 100;
  return (
    <div className="min-h-screen bg-[#faf9f6] flex flex-col font-['Inter'] antialiased">
      <style>
        {`
          @media print {
            .print\\:hidden { display: none !important; }
            body { background: white !important; margin: 0; padding: 0; }
            main { padding: 0 !important; width: 100% !important; max-width: none !important; display: block !important; }
            #root { padding: 0 !important; }
            .min-h-screen { min-height: 0 !important; height: auto !important; }
            .bg-\\[\\#faf9f6\\] { background: white !important; }
            .shadow-2xl, .shadow-xl, .shadow-lg, .shadow-md { box-shadow: none !important; }
            .border-stone-100 { border-color: #f1f1f1 !important; border-width: 1px !important; }
            .rounded-\\[2\\.5rem\\], .rounded-\\[3rem\\] { border-radius: 1rem !important; }
            button, .sticky, header, footer { display: none !important; }
            .max-w-2xl { max-width: 100% !important; margin: 0 !important; }
            * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          }
        `}
      </style>
      <div className="sticky top-0 z-10 bg-[#faf9f6]/90 backdrop-blur-lg border-b border-stone-100/80 print:hidden">
        <div className="max-w-2xl mx-auto px-6 py-4 flex items-center justify-between">
          <button onClick={restart} aria-label="Close and restart" className="w-10 h-10 flex items-center justify-center bg-white border border-stone-200 rounded-full shadow-sm hover:bg-stone-50 hover:border-stone-300 transition-all">
             <svg className="w-5 h-5 text-stone-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
          {!hideProgress && (
            <div className="flex-1 px-6">
              <div className="w-full bg-stone-200/60 h-1 rounded-full overflow-hidden" role="progressbar" aria-valuenow={Math.round(state.section === 'assessment' ? progress : 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full rounded-full transition-all duration-500 ease-out" style={{ width: `${state.section === 'assessment' ? progress : 100}%`, background: `linear-gradient(90deg, ${BRAND.blue}, ${BRAND.orange})` }}></div>
              </div>
            </div>
          )}
          <button onClick={toggleLanguage} aria-label={`Switch to ${state.language === 'en' ? 'Spanish' : 'English'}`} className="text-[10px] font-bold text-stone-500 uppercase tracking-wide bg-white px-4 py-2.5 min-h-[44px] border border-stone-200 rounded-full hover:text-stone-800 hover:border-stone-300 transition-all">
            {state.language === 'en' ? 'ES' : 'EN'}
          </button>
        </div>
      </div>
      <main className="flex-1 flex items-center justify-center p-6 pb-20">
        {children}
      </main>
      <footer className="py-8 text-center print:hidden">
        <p className="text-xs font-medium text-gray-400 uppercase tracking-wide">
          &copy; {new Date().getFullYear()} Health Matters Clinic. All Rights Reserved.
        </p>
      </footer>
    </div>
  );
};

// --- MAIN APP ---

const App: React.FC = () => {
  const defaultState: AssessmentState = {
    answers: {},
    rootCauses: [],
    lifeEvents: [],
    currentStep: -1,
    section: 'intro',
    language: Language.EN,
    gamePlanStep: 0,
    gamePlan: { ...EMPTY_GAME_PLAN }
  };

  const [state, setState] = useState<AssessmentState>(defaultState);
  const [savedState, setSavedState] = useState<AssessmentState | null>(null);
  const [isCaregiver, setIsCaregiver] = useState(false);
  const [showProviderLetter, setShowProviderLetter] = useState(false);
  const [letterCopied, setLetterCopied] = useState(false);
  const [showSafetyGuardrail, setShowSafetyGuardrail] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [connectFormVisible, setConnectFormVisible] = useState(false);
  const [connectName, setConnectName] = useState('');
  const [connectContact, setConnectContact] = useState('');
  const [connectSubmitted, setConnectSubmitted] = useState(false);
  const [connectSubmitting, setConnectSubmitting] = useState(false);
  const [connectError, setConnectError] = useState(false);
  const aggregatePinged = useRef(false);

  // Restore session on mount. Always sanitize, since older stored payloads can
  // be missing fields the current code paths assume exist (e.g. therapist,
  // smsOptIn). A missing field on restore is the exact root cause of the
  // blank-screen game-plan crash, so we never trust raw JSON here.
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('vibeCheckState');
      if (saved) {
        const parsed = JSON.parse(saved);
        const safe = sanitizeRestoredState(parsed);
        if (safe && safe.section && safe.section !== 'intro') {
          setSavedState(safe);
        } else {
          sessionStorage.removeItem('vibeCheckState');
        }
      }
    } catch {
      try { sessionStorage.removeItem('vibeCheckState'); } catch {}
    }
  }, []);

  // Save session on every state change (except intro)
  useEffect(() => {
    if (state.section !== 'intro') {
      sessionStorage.setItem('vibeCheckState', JSON.stringify(state));
    }
  }, [state]);

  const t = STRINGS[state.language];

  // Anonymous aggregate ping, fires once when the results section loads, no PII sent
  useEffect(() => {
    if (state.section !== 'results' || aggregatePinged.current) return;
    aggregatePinged.current = true;
    const phq = calculatePHQ9(state.answers, state.language);
    const gad = calculateGAD7(state.answers, state.language);
    fetch('https://hmc-volunteer-portal-172668994130.us-central1.run.app/api/public/check-yourself-aggregate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phq9_severity: phq.severity,
        gad7_severity: gad.severity,
        // Anonymous per-install id, generated locally and HMAC'd server side, so
        // completed screenings can be counted per device without identifying anyone.
        anonId: getScreeningAnonId(),
        lang: state.language,
      }),
    }).catch(() => {}); // silent, never block or alert the user
  }, [state.section, state.answers, state.language]);

  const handleConnectSubmit = async () => {
    if (!connectContact.trim() || connectSubmitting) return;
    setConnectSubmitting(true);
    const phq = calculatePHQ9(state.answers, state.language);
    const gad = calculateGAD7(state.answers, state.language);
    try {
      const response = await fetch('https://hmc-volunteer-portal-172668994130.us-central1.run.app/api/public/check-yourself-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: connectName.trim(),
          contact: connectContact.trim(),
          // Pressing "reach out to me" is the request; the server keeps contact details for it.
          requestFollowup: true,
          phq9_severity: phq.severity,
          gad7_severity: gad.severity,
          suicidal_ideation: (state.answers['p9'] ?? 0) > 0,
          lang: state.language,
        }),
      });
      if (!response.ok) throw new Error('server error');
      setConnectSubmitted(true);
    } catch {
      setConnectError(true);
    } finally {
      setConnectSubmitting(false);
    }
  };

  // --- HANDLERS ---
  const handleStart = () => {
    setState(prev => ({ ...prev, section: 'caregiver-intro', currentStep: 0, answers: {}, rootCauses: [], lifeEvents: [] }));
  };

  const startAssessment = (caregiver: boolean) => {
    setIsCaregiver(caregiver);
    setState(prev => ({ ...prev, section: 'assessment' }));
  };

  const handleAnswer = (value: number) => {
    const currentQ = QUESTIONS[state.currentStep];
    if (!currentQ) return;
    const newAnswers = { ...state.answers, [currentQ.id]: value };
    // Safety guardrail: pause on p9 if any non-zero (non-"Nah") answer selected
    if (currentQ.id === 'p9' && value > 0) {
      setState(prev => ({ ...prev, answers: newAnswers }));
      setShowSafetyGuardrail(true);
      return;
    }
    if (state.currentStep === QUESTIONS.length - 1) {
      setState(prev => ({ ...prev, answers: newAnswers, section: 'life-events' }));
    } else {
      setState(prev => ({ ...prev, answers: newAnswers, currentStep: prev.currentStep + 1 }));
    }
  };

  const dismissSafetyGuardrail = () => {
    setShowSafetyGuardrail(false);
    // Advance past p9
    if (state.currentStep === QUESTIONS.length - 1) {
      setState(prev => ({ ...prev, section: 'life-events' }));
    } else {
      setState(prev => ({ ...prev, currentStep: prev.currentStep + 1 }));
    }
  };

  const toggleList = (field: 'rootCauses' | 'lifeEvents', id: string) => {
    setState(prev => ({
      ...prev,
      [field]: prev[field].includes(id) ? prev[field].filter(i => i !== id) : [...prev[field], id]
    }));
  };

  const goToResults = () => {
    setState(prev => ({ ...prev, section: 'results' }));
    window.scrollTo(0, 0);
  };

  const startGamePlan = () => {
    setState(prev => ({ ...prev, section: 'game-plan', gamePlanStep: 1 }));
    window.scrollTo(0, 0);
  };

  const updateGamePlan = (field: string, value: any) => {
    setState(prev => ({
      ...prev,
      gamePlan: { ...prev.gamePlan, [field]: value }
    }));
  };

  const updateGamePlanNested = (parent: 'contact1' | 'contact2' | 'therapist', field: string, value: string) => {
    setState(prev => ({
      ...prev,
      gamePlan: {
        ...prev.gamePlan,
        [parent]: { ...prev.gamePlan[parent], [field]: value }
      }
    }));
  };

  const toggleGamePlanTool = (id: string) => {
    setState(prev => ({
      ...prev,
      gamePlan: {
        ...prev.gamePlan,
        tools: prev.gamePlan.tools.includes(id) 
          ? prev.gamePlan.tools.filter(t => t !== id) 
          : [...prev.gamePlan.tools, id]
      }
    }));
  };

  const restart = () => {
    sessionStorage.removeItem('vibeCheckState');
    setIsCaregiver(false);
    setShowProviderLetter(false);
    setLetterCopied(false);
    setConnectSubmitted(false);
    setConnectFormVisible(false);
    setConnectName('');
    setConnectContact('');
    setIsSharing(false);
    setShareCopied(false);
    setConnectError(false);
    aggregatePinged.current = false;
    setState(prev => ({
      ...prev,
      answers: {},
      rootCauses: [],
      lifeEvents: [],
      currentStep: -1,
      section: 'intro',
      gamePlanStep: 0,
      gamePlan: { ...EMPTY_GAME_PLAN }
    }));
  };

  const toggleLanguage = () => {
    setState(prev => ({
      ...prev,
      language: prev.language === Language.EN ? Language.ES : Language.EN
    }));
  };

  const handleShare = async () => {
    if (isSharing) return;
    setIsSharing(true);
    const shareText = `I just completed a wellness check at Health Matters Clinic. Check it out at healthmatters.clinic`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Health Matters Clinic Wellness Check',
          text: shareText,
          url: 'https://www.healthmatters.clinic',
        });
      } catch (err) {
        // User cancelled or error, fall through to clipboard
      }
    }
    // Fallback: copy URL to clipboard
    if (!navigator.share) {
      try {
        await navigator.clipboard.writeText('https://www.healthmatters.clinic');
      } catch {
        const el = document.createElement('textarea');
        el.value = 'https://www.healthmatters.clinic';
        el.style.position = 'fixed'; el.style.opacity = '0';
        document.body.appendChild(el); el.focus(); el.select();
        try { document.execCommand('copy'); } catch {}
        document.body.removeChild(el);
      }
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 3000);
    }
    setIsSharing(false);
  };

  const handleDownload = () => {
    const phq = calculatePHQ9(state.answers, state.language);
    const gad = calculateGAD7(state.answers, state.language);
    const lang = state.language;
    const isEn = lang === Language.EN;
    const date = new Date().toLocaleDateString();
    const optionLabels = SCORING_OPTIONS.map(o => o.label[lang]);

    let text = '';
    text += '═══════════════════════════════════════\n';
    text += isEn ? '  YOUR ENERGY REPORT\n' : '  TU REPORTE DE ENERGÍA\n';
    text += '  Health Matters Clinic\n';
    text += `  ${date}\n`;
    text += '═══════════════════════════════════════\n\n';

    // Safety flag rides above the scores so a downloaded copy cannot be read as
    // "moderate" with no mention that thoughts of self-harm were reported.
    if ((state.answers['p9'] ?? 0) > 0) {
      text += (isEn ? 'SAFETY NOTICE\n' : 'AVISO DE SEGURIDAD\n') + t.safetyResultBody + '\n\n';
    }

    text += `${t.moodLabel.toUpperCase()} (PHQ-9)\n`;
    text += `${isEn ? 'Score' : 'Puntuación'}: ${phq.score}/27, ${phq.label}\n`;
    text += `"${phq.clinicalTranslation}${(state.answers['p9'] ?? 0) > 0 ? t.safetyClinicalSuffix : ''}"\n\n`;

    text += `${t.anxietyLabel.toUpperCase()} (GAD-7)\n`;
    text += `${isEn ? 'Score' : 'Puntuación'}: ${gad.score}/21, ${gad.label}\n`;
    text += `"${gad.clinicalTranslation}"\n\n`;

    text += '───────────────────────────────────────\n';
    text += isEn ? 'YOUR RESPONSES\n' : 'TUS RESPUESTAS\n';
    text += '───────────────────────────────────────\n\n';

    QUESTIONS.forEach((q, i) => {
      const answer = state.answers[q.id];
      const answerLabel = answer !== undefined ? optionLabels[answer] : ', ';
      text += `${i + 1}. ${q.text[lang]}\n`;
      text += `   → ${answerLabel} (${answer ?? 0}/3)\n\n`;
    });

    if (state.lifeEvents.length > 0) {
      text += '───────────────────────────────────────\n';
      text += isEn ? 'LIFE CONTEXT\n' : 'CONTEXTO DE VIDA\n';
      text += '───────────────────────────────────────\n';
      text += (isEn ? 'Life Events: ' : 'Eventos de Vida: ') +
        state.lifeEvents.map(id => LIFE_EVENT_OPTIONS.find(o => o.id === id)?.label[lang]).filter(Boolean).join(', ') + '\n\n';
    }

    if (state.rootCauses.length > 0) {
      text += (isEn ? 'Environmental Stressors: ' : 'Estresores Ambientales: ') +
        state.rootCauses.map(id => SDOH_OPTIONS.find(o => o.id === id)?.label[lang]).filter(Boolean).join(', ') + '\n\n';
    }

    const isMinimal = phq.score < 5 && gad.score < 5;
    const script = isMinimal
      ? (isEn
          ? `"I completed a wellness screening using validated PHQ-9 and GAD-7 tools. My results indicate minimal clinical symptoms (Score ${phq.score}/${gad.score}). I am currently doing alright and would like to proactively discuss maintaining my wellness and staying on top of my mental health."`
          : `"Completé un chequeo de bienestar usando las herramientas validadas PHQ-9 y GAD-7. Mis resultados indican síntomas clínicos mínimos (Puntuación ${phq.score}/${gad.score}). Me siento bien por ahora y me gustaría hablar proactivamente sobre cómo mantener mi bienestar y mi salud mental."`)
      : (isEn
          ? `"I completed a wellness screening using validated PHQ-9 and GAD-7 tools. My results indicate a score of ${phq.score} for mood and ${gad.score} for anxiety. I would like to discuss how my current environmental stressors and life transitions are impacting my daily quality of life."`
          : `"Completé un chequeo de bienestar usando las herramientas validadas PHQ-9 y GAD-7. Mis resultados indican una puntuación de ${phq.score} para el ánimo y ${gad.score} para la ansiedad. Me gustaría hablar sobre cómo mis factores de estrés ambientales y transiciones de vida actuales están afectando mi calidad de vida diaria."`);

    text += '───────────────────────────────────────\n';
    text += isEn ? 'PATIENT ADVOCACY SCRIPT\n' : 'GUION DE DEFENSA DEL PACIENTE\n';
    text += '───────────────────────────────────────\n';
    text += script + '\n\n';

    text += '───────────────────────────────────────\n';
    text += isEn ? 'CRISIS RESOURCES\n' : 'RECURSOS DE CRISIS\n';
    text += '───────────────────────────────────────\n';
    text += '988 Suicide & Crisis Lifeline\n';
    text += '741741 Crisis Text Line (Text HOME)\n';
    text += 'LA County ACCESS: 1-800-854-7771\n';
    text += 'CHIRLA: 1-888-624-4752\n\n';
    text += 'Health Matters Clinic: (323) 990-4325\n';
    text += 'healthmatters.clinic\n';

    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wellness-check-${date.replace(/\//g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleOptInSubmit = (type: 'sms' | 'app') => {
    const key = type === 'sms' ? 'hmcSmsOptIn' : 'hmcAppOptIn';
    localStorage.setItem(key, 'true');
    localStorage.setItem(`${key}Date`, new Date().toISOString());

    // Submit opt-in signal to portal, contact info captured via RSVP separately
    const label = type === 'sms' ? 'SMS Check-In Opt-In' : 'App Community Opt-In';
    fetch('https://hmc-volunteer-portal-172668994130.us-central1.run.app/api/public/rsvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'checkyourself-optin',
        eventTitle: 'Check Yourself, ' + label,
        eventDate: new Date().toLocaleDateString(),
        name: 'Opt-In (Check Yourself)',
        email: '',
        phone: '',
        needs: label,
        source: 'Check Yourself Tool',
        lang: state.language,
      }),
    }).catch(() => {}); // silent fail, localStorage is the source of truth
  };

  // --- VIEWS ---

  if (state.section === 'intro') {
    return (
      <div className="bg-[#faf9f6] flex flex-col font-['Inter']" style={{ minHeight: '100dvh' }}>
        <div className="flex flex-1 flex-col items-center justify-center p-4 py-8 md:p-8">
        {savedState && (
          <div className="w-full max-w-xl mb-6 bg-white rounded-2xl shadow-lg p-6 border border-stone-200 flex flex-col sm:flex-row items-center gap-4" style={{ animation: 'fadeSlideUp 0.4s ease-out' }}>
            <div className="flex-1 text-center sm:text-left">
              <p className="font-bold text-stone-800 text-sm">{t.resumePrompt}</p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => { setState(savedState); setSavedState(null); }} className="px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-white rounded-full shadow-md" style={{ backgroundColor: BRAND.blue }}>{t.resumeYes}</button>
              <button onClick={() => { sessionStorage.removeItem('vibeCheckState'); setSavedState(null); }} className="px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-stone-500 bg-stone-100 rounded-full hover:bg-stone-200 transition-colors">{t.resumeNo}</button>
            </div>
          </div>
        )}
        <div className="w-full max-w-xl bg-white rounded-[3rem] shadow-2xl p-10 md:p-16 text-center flex flex-col items-center border border-stone-100 mb-8" style={{ animation: 'fadeSlideUp 0.6s ease-out' }}>
          <style>{`
            @keyframes fadeSlideUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }
            @keyframes pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.05); } }
          `}</style>
          <div className="w-20 h-20 rounded-[1.75rem] flex items-center justify-center mb-8 shadow-xl" style={{ background: `linear-gradient(135deg, ${BRAND.blue}, ${BRAND.blueDark})` }}>
             <svg className="w-9 h-9 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 10V3L4 14h7v7l9-11h-7z"></path></svg>
          </div>
          <h1 className="font-display text-6xl md:text-7xl text-stone-900 mb-3 leading-[0.85] tracking-wide">{t.title}</h1>
          <p className="font-medium mb-8 uppercase tracking-wide text-[10px]" style={{ color: BRAND.blue }}>{t.subtitle}</p>
          <p className="font-accent text-stone-600 mb-12 text-xl leading-relaxed font-medium max-w-sm">
            {t.intro}
          </p>

          <div className="w-full space-y-5">
            <ActionButton onClick={handleStart} className="w-full py-5 text-xl" color={BRAND.blue}>
              {t.start}
            </ActionButton>
            <p className="text-[10px] font-medium text-stone-400 leading-relaxed px-4 italic">
              {t.disclaimer}
            </p>
            <button onClick={toggleLanguage} className="w-full text-xs font-bold text-stone-400 hover:text-stone-900 uppercase tracking-wide transition-colors py-2">
              {state.language === Language.EN ? 'Hacerlo en Español' : 'Check in in English'}
            </button>
          </div>
        </div>

        <div className="text-center space-y-3">
           <h4 className="text-stone-400 font-medium text-[10px] uppercase tracking-wide">{t.checkYourself}</h4>
           <a href={HMC_SITE_URL} target="_top" className="inline-flex min-h-[40px] items-center gap-2 rounded-full px-3 text-[10px] font-medium uppercase tracking-wide text-stone-400 outline-none transition-colors hover:text-stone-800 focus-visible:ring-2 focus-visible:ring-[#233dff] focus-visible:ring-offset-2">
              <svg aria-hidden="true" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>
              {t.backToClinic}
           </a>
        </div>
        </div>
      </div>
    );
  }

  if (state.section === 'caregiver-intro') {
    return (
      <div className="bg-[#faf9f6] flex flex-col font-['Inter']" style={{ minHeight: '100dvh' }}>
        <div className="flex flex-1 flex-col items-center justify-center p-4 md:p-8">
        <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }`}</style>
        <div className="w-full max-w-xl bg-white rounded-[3rem] shadow-2xl p-10 md:p-14 text-center flex flex-col items-center border border-stone-100" style={{ animation: 'fadeSlideUp 0.5s ease-out' }}>
          <div className="w-16 h-16 rounded-[1.25rem] flex items-center justify-center mb-8 shadow-lg" style={{ background: `linear-gradient(135deg, ${BRAND.blue}, ${BRAND.blueDark})` }}>
            <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"></path></svg>
          </div>
          <h1 className="font-display text-4xl md:text-5xl text-stone-900 mb-4 leading-tight tracking-wide">
            {(t as any).caregiverIntroTitle || 'Who is this check-in for?'}
          </h1>
          <p className="text-stone-500 font-medium text-sm mb-10 max-w-sm leading-relaxed">
            {state.language === 'en'
              ? 'This helps us give you the most relevant support and resources.'
              : 'Esto nos ayuda a darte el apoyo y los recursos más relevantes.'}
          </p>
          <div className="w-full space-y-4">
            <button
              onClick={() => startAssessment(false)}
              className="w-full p-6 text-left rounded-2xl border-2 border-stone-100 bg-white hover:border-stone-400 hover:shadow-lg transition-all flex items-center justify-between group active:scale-[0.98]"
            >
              <div className="text-left">
                <p className="font-bold text-stone-800 text-lg group-hover:text-stone-900">
                  {(t as any).caregiverIntroSelf || 'For me, checking my own wellbeing'}
                </p>
              </div>
              <div className="w-8 h-8 rounded-full border-2 border-stone-200 group-hover:border-stone-400 flex items-center justify-center flex-shrink-0 ml-4 transition-all">
                <svg className="w-4 h-4 text-stone-300 group-hover:text-stone-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7"></path></svg>
              </div>
            </button>
            <button
              onClick={() => startAssessment(true)}
              className="w-full p-6 text-left rounded-2xl border-2 border-stone-100 bg-white hover:border-stone-400 hover:shadow-lg transition-all flex items-center justify-between group active:scale-[0.98]"
            >
              <div className="text-left">
                <p className="font-bold text-stone-800 text-lg group-hover:text-stone-900">
                  {(t as any).caregiverIntroOther || 'For someone I love, checking in on them'}
                </p>
                <p className="text-[11px] font-medium text-stone-400 mt-1 uppercase tracking-wide">
                  {state.language === 'en' ? 'Includes caregiver support for you' : 'Incluye apoyo para ti como cuidador/a'}
                </p>
              </div>
              <div className="w-8 h-8 rounded-full border-2 border-stone-200 group-hover:border-stone-400 flex items-center justify-center flex-shrink-0 ml-4 transition-all">
                <svg className="w-4 h-4 text-stone-300 group-hover:text-stone-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7"></path></svg>
              </div>
            </button>
          </div>
          <button onClick={restart} className="mt-8 text-xs font-bold text-stone-400 hover:text-stone-700 uppercase tracking-wide transition-colors">
            {t.back}
          </button>
        </div>
        </div>
      </div>
    );
  }

  // Safety guardrail overlay, shown when p9 answered with anything other than "Nah"
  if (state.section === 'assessment' && showSafetyGuardrail) {
    return (
      <Layout state={state} restart={restart} toggleLanguage={toggleLanguage}>
        <div className="w-full max-w-2xl" style={{ animation: 'fadeSlideUp 0.5s ease-out' }}>
          <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
          <div className="rounded-3xl border-2 p-8 md:p-10" style={{ borderColor: BRAND.red, backgroundColor: '#fff5f5' }}>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: BRAND.red }}>
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"></path>
                </svg>
              </div>
              <h2 className="font-accent text-2xl md:text-3xl font-semibold text-stone-900 leading-snug">
                {t.safetyGuardrailHeading}
              </h2>
            </div>
            <p className="text-stone-700 text-lg leading-relaxed mb-8">
              {t.safetyGuardrailBody}
            </p>
            <div className="grid gap-3 mb-8">
              <a
                href="tel:988"
                className="flex items-center gap-4 p-5 rounded-2xl text-white font-bold text-lg transition-all hover:opacity-90 active:scale-[0.98]"
                style={{ backgroundColor: BRAND.red }}
              >
                <svg className="w-6 h-6 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"></path>
                </svg>
                {t.safetyGuardrail988}
              </a>
              <a
                href="sms:741741&body=HOME"
                className="flex items-center gap-4 p-5 rounded-2xl font-bold text-lg transition-all hover:opacity-90 active:scale-[0.98] border-2"
                style={{ borderColor: BRAND.red, color: BRAND.red, backgroundColor: 'white' }}
              >
                <svg className="w-6 h-6 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"></path>
                </svg>
                {t.safetyGuardrailCrisisText}
              </a>
              <a
                href="tel:911"
                className="flex items-center gap-4 p-4 rounded-2xl font-bold text-base transition-all hover:opacity-90 active:scale-[0.98]"
                style={{ backgroundColor: '#fef9c3', color: '#78350f', border: '1px solid #fde68a' }}
              >
                <svg className="w-5 h-5 flex-shrink-0 text-stone-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
                </svg>
                {t.safetyGuardrailEmergency}
              </a>
            </div>
            <p className="text-[10px] text-stone-400 leading-relaxed mb-8">
              {t.safetyGuardrailLegal}
            </p>
            <button
              onClick={dismissSafetyGuardrail}
              className="w-full p-4 rounded-2xl font-semibold text-stone-600 text-base transition-all hover:bg-stone-100 border-2 border-stone-200"
            >
              {state.language === 'en' ? 'Continue screening' : 'Continuar evaluación'}
            </button>
          </div>
        </div>
      </Layout>
    );
  }

  if (state.section === 'assessment') {
    const currentQ = QUESTIONS[state.currentStep];
    const catColor = currentQ?.category === 'mood' ? BRAND.pink : BRAND.orange;
    const qNum = state.currentStep + 1;
    const qTotal = QUESTIONS.length;
    return (
      <Layout state={state} restart={restart} toggleLanguage={toggleLanguage}>
        <div className="w-full max-w-2xl" style={{ animation: 'fadeSlideUp 0.5s ease-out' }}>
          <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
          <div className="mb-10">
            <div className="flex items-center gap-3 mb-4">
              <span className="font-display text-sm tracking-wider" style={{ color: catColor }}>
                {qNum}/{qTotal}
              </span>
              <span className="text-[10px] font-medium uppercase tracking-wide" style={{ color: catColor }}>
                {currentQ?.category === 'mood' ? t.moodLabel : t.anxietyLabel}
              </span>
            </div>
            <h2 className="font-accent text-2xl md:text-4xl font-medium text-stone-900 leading-snug">
              {currentQ?.text[state.language]}
            </h2>
          </div>
          <div className="grid gap-3" role="radiogroup" aria-label="Response options">
            {SCORING_OPTIONS.map((option) => (
              <button
                key={option.value}
                onClick={() => handleAnswer(option.value)}
                role="radio"
                aria-checked={state.answers[currentQ?.id] === option.value}
                className="w-full p-5 md:p-6 text-left rounded-2xl bg-white border-2 border-stone-100 hover:border-stone-400 transition-all group flex items-center justify-between hover:shadow-lg active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ outlineColor: BRAND.blue }}
              >
                <span className="text-lg md:text-xl font-bold text-stone-700 group-hover:text-stone-900">{option.label[state.language]}</span>
                <div className="w-8 h-8 rounded-full border-2 border-stone-200 group-hover:border-stone-400 flex items-center justify-center transition-all flex-shrink-0 ml-4">
                  <div className="w-3.5 h-3.5 rounded-full opacity-0 group-hover:opacity-30 transition-opacity" style={{ backgroundColor: catColor }}></div>
                </div>
              </button>
            ))}
          </div>
          <p className="mt-10 text-[10px] font-medium text-stone-300 uppercase tracking-wide text-center leading-relaxed">
            {t.overLast2Weeks}
          </p>
        </div>
      </Layout>
    );
  }

  if (state.section === 'life-events') {
    return (
      <Layout state={state} restart={restart} toggleLanguage={toggleLanguage}>
        <div className="w-full max-w-2xl" style={{ animation: 'fadeSlideUp 0.5s ease-out' }}>
           <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
           <h4 className="font-medium text-[10px] uppercase tracking-wide mb-4" style={{ color: BRAND.yellow }}>{t.contextHeader}</h4>
           <h1 className="font-display text-5xl md:text-6xl text-stone-900 mb-4 leading-none tracking-wide">{t.lifeEventTitle}</h1>
           <p className="font-accent text-stone-600 mb-10 text-lg font-medium">{t.lifeEventSub}</p>
           <div className="grid gap-3">
              {LIFE_EVENT_OPTIONS.map(opt => (
                <button key={opt.id} onClick={() => toggleList('lifeEvents', opt.id)} className={`w-full p-5 text-left rounded-2xl border transition-all flex items-center justify-between ${state.lifeEvents.includes(opt.id) ? 'bg-stone-50 shadow-md border-stone-300' : 'border-stone-100 bg-white hover:border-stone-300'}`}>
                  <span className={`text-lg font-bold ${state.lifeEvents.includes(opt.id) ? 'text-stone-900' : 'text-stone-700'}`}>{opt.label[state.language]}</span>
                  <div className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors ${state.lifeEvents.includes(opt.id) ? 'border-transparent' : 'border-stone-200'}`} style={{ backgroundColor: state.lifeEvents.includes(opt.id) ? BRAND.yellow : '' }}>
                    {state.lifeEvents.includes(opt.id) && <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"></path></svg>}
                  </div>
                </button>
              ))}
           </div>
           <ActionButton onClick={() => setState(prev => ({ ...prev, section: 'root-cause' }))} className="w-full text-2xl mt-12" color={BRAND.blue}>
             {t.next}
           </ActionButton>
        </div>
      </Layout>
    );
  }

  if (state.section === 'root-cause') {
    return (
      <Layout state={state} restart={restart} toggleLanguage={toggleLanguage}>
        <div className="w-full max-w-2xl" style={{ animation: 'fadeSlideUp 0.5s ease-out' }}>
           <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
           <h4 className="font-medium text-[10px] uppercase tracking-wide mb-4" style={{ color: BRAND.orange }}>{t.environmentHeader}</h4>
           <h1 className="font-display text-5xl md:text-6xl text-stone-900 mb-4 leading-none tracking-wide">{t.rootCauseTitle}</h1>
           <p className="font-accent text-stone-600 mb-10 text-lg font-medium">{t.rootCauseSub}</p>
           <div className="grid gap-3">
              {SDOH_OPTIONS.map(opt => (
                <button key={opt.id} onClick={() => toggleList('rootCauses', opt.id)} className={`w-full p-5 text-left rounded-2xl border transition-all flex items-center justify-between ${state.rootCauses.includes(opt.id) ? 'bg-stone-50 shadow-md border-stone-300' : 'border-stone-100 bg-white hover:border-stone-300'}`}>
                  <span className={`text-lg font-bold ${state.rootCauses.includes(opt.id) ? 'text-stone-900' : 'text-stone-700'}`}>{opt.label[state.language]}</span>
                  <div className={`w-6 h-6 rounded-md border flex items-center justify-center transition-colors ${state.rootCauses.includes(opt.id) ? 'border-transparent' : 'border-stone-200'}`} style={{ backgroundColor: state.rootCauses.includes(opt.id) ? BRAND.orange : '' }}>
                    {state.rootCauses.includes(opt.id) && <svg className="w-4 h-4 text-white" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"></path></svg>}
                  </div>
                </button>
              ))}
           </div>
           <ActionButton onClick={goToResults} className="w-full text-2xl mt-12" color={BRAND.blue}>
             {t.rootCauseNext}
           </ActionButton>
        </div>
      </Layout>
    );
  }

  if (state.section === 'results') {
    const phq = calculatePHQ9(state.answers, state.language);
    const gad = calculateGAD7(state.answers, state.language);
    const hasSuicidalIdeation = state.answers['p9'] > 0;
    const hasSevereSymptoms = phq.severity === 'severe' || gad.severity === 'severe' || phq.severity === 'moderately-severe';
    const lang = state.language;
    const isEn = lang === Language.EN;
    const date = new Date().toLocaleDateString();

    const lifeEventLabels = state.lifeEvents.map(id => LIFE_EVENT_OPTIONS.find(o => o.id === id)?.label[lang]).filter(Boolean).join(', ');
    const rootCauseLabels = state.rootCauses.map(id => SDOH_OPTIONS.find(o => o.id === id)?.label[lang]).filter(Boolean).join(', ');

    const providerLetterText = isEn
      ? `Date: ${date}\n\nTo My Healthcare Provider,\n\nI am sharing the results of a mental health screening I completed using validated tools (PHQ-9 and GAD-7).\n\n${hasSuicidalIdeation ? '*** SAFETY FLAG — REQUIRES CLINICAL ATTENTION ***\nPatient indicated thoughts of self-harm or suicidal ideation (PHQ-9 Item 9, score > 0).\nImmediate clinical evaluation for safety risk is strongly recommended before reviewing scores below.\n\n' : ''}MOOD SCREENING (PHQ-9)\nScore: ${phq.score}/27\nSeverity: ${phq.severity}\nClinical note: "${phq.clinicalTranslation}"\n\nANXIETY SCREENING (GAD-7)\nScore: ${gad.score}/21\nSeverity: ${gad.severity}\nClinical note: "${gad.clinicalTranslation}"\n\n${state.lifeEvents.length > 0 ? `RECENT LIFE EVENTS:\n${lifeEventLabels}\n\n` : ''}${state.rootCauses.length > 0 ? `CURRENT STRESSORS:\n${rootCauseLabels}\n\n` : ''}I would like to discuss these results and what they mean for my care. I want to understand my options and next steps.\n\nThank you,\nYour patient\n\n---\nCompleted via healthmatters.clinic\nPHQ-9 and GAD-7 are validated clinical screening tools (Kroenke et al.; Spitzer et al.).\nThis is a screening summary, not a clinical diagnosis. Please evaluate in full context.`
      : `Fecha: ${date}\n\nPara mi Proveedor de Salud,\n\nComparto los resultados de una evaluación de salud mental que completé usando herramientas validadas (PHQ-9 y GAD-7).\n\n${hasSuicidalIdeation ? '*** ALERTA DE SEGURIDAD — REQUIERE ATENCION CLINICA ***\nEl paciente indicó pensamientos de autolesión o ideación suicida (PHQ-9 Ítem 9, puntuación > 0).\nSe recomienda evaluación clínica inmediata del riesgo de seguridad antes de revisar las puntuaciones.\n\n' : ''}EVALUACION DE ANIMO (PHQ-9)\nPuntuación: ${phq.score}/27\nGravedad: ${phq.severity}\nNota clínica: "${phq.clinicalTranslation}"\n\nEVALUACION DE ANSIEDAD (GAD-7)\nPuntuación: ${gad.score}/21\nGravedad: ${gad.severity}\nNota clínica: "${gad.clinicalTranslation}"\n\n${state.lifeEvents.length > 0 ? `EVENTOS DE VIDA RECIENTES:\n${lifeEventLabels}\n\n` : ''}${state.rootCauses.length > 0 ? `ESTRESORES ACTUALES:\n${rootCauseLabels}\n\n` : ''}Me gustaría hablar sobre estos resultados y lo que significan para mi atención médica.\n\nGracias,\nSu paciente\n\n---\nCompletado en healthmatters.clinic\nPHQ-9 y GAD-7 son herramientas de detección clínica validadas.\nEste es un resumen de detección, no un diagnóstico clínico.`;

    const copyProviderLetter = () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(providerLetterText).then(() => {
          setLetterCopied(true);
          setTimeout(() => setLetterCopied(false), 3000);
        }).catch(() => {
          // Fallback for iOS Safari, create a textarea, select, execCommand
          fallbackCopy(providerLetterText);
        });
      } else {
        fallbackCopy(providerLetterText);
      }
    };

    const fallbackCopy = (text: string) => {
      const el = document.createElement('textarea');
      el.value = text;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.focus();
      el.select();
      try {
        document.execCommand('copy');
        setLetterCopied(true);
        setTimeout(() => setLetterCopied(false), 3000);
      } catch {}
      document.body.removeChild(el);
    };

    const isMinimal = phq.score < 5 && gad.score < 5;
    
    const talkingPointsEn = isMinimal 
      ? `"I completed a wellness screening using validated PHQ-9 and GAD-7 tools. My results indicate minimal clinical symptoms (Score ${phq.score}/${gad.score}). I am currently doing alright and would like to proactively discuss maintaining my wellness and staying on top of my mental health."`
      : `"I completed a wellness screening using validated PHQ-9 and GAD-7 tools. My results indicate a score of ${phq.score} for mood and ${gad.score} for anxiety. I would like to discuss how my current environmental stressors and life transitions are impacting my daily quality of life."`;
    
    const talkingPointsEs = isMinimal
      ? `"Completé un chequeo de bienestar usando las herramientas validadas PHQ-9 y GAD-7. Mis resultados indican síntomas clínicos mínimos (Puntuación ${phq.score}/${gad.score}). Me siento bien por ahora y me gustaría hablar proactivamente sobre cómo mantener mi bienestar y mi salud mental."`
      : `"Completé un chequeo de bienestar usando las herramientas validadas PHQ-9 y GAD-7. Mis resultados indican una puntuación de ${phq.score} para el ánimo y ${gad.score} para la ansiedad. Me gustaría hablar sobre cómo mis factores de estrés ambientales y transiciones de vida actuales están afectando mi calidad de vida diaria."`;

    const scriptText = state.language === Language.EN ? talkingPointsEn : talkingPointsEs;
    const isAlreadyOptedIn = !!(state.gamePlan?.smsOptIn || state.gamePlan?.appOptIn);

    return (
      <Layout state={state} restart={restart} toggleLanguage={toggleLanguage}>
        <div className="w-full max-w-2xl bg-white rounded-[2.5rem] shadow-2xl border border-stone-100 overflow-hidden pb-12 print:shadow-none print:border print:border-stone-200 print:rounded-[1rem]" style={{ animation: 'fadeSlideUp 0.5s ease-out' }}>
          <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
          {/* Print-only safety notice. The on-screen crisis banner below is print:hidden
              because its gradient and tel: buttons do not survive printing, which left a
              printed or saved copy of an at-risk result with no safety context at all. */}
          { (hasSuicidalIdeation || hasSevereSymptoms) && (
            <div className="hidden print:block border-2 border-stone-800 rounded-lg p-5 m-6">
              <p className="font-bold text-stone-900 text-sm uppercase tracking-wide mb-2">
                {isEn ? 'Safety Notice' : 'Aviso de Seguridad'}
              </p>
              <p className="text-stone-800 text-sm leading-relaxed mb-3">
                {hasSuicidalIdeation
                  ? t.safetyResultBody
                  : (isEn
                      ? 'This screening showed symptoms in the higher range. Please review it with a clinician or a trusted person.'
                      : 'Esta evaluación mostró síntomas en el rango más alto. Por favor revísela con un profesional o una persona de confianza.')}
              </p>
              <p className="text-stone-800 text-sm leading-relaxed">
                988 {isEn ? 'Suicide & Crisis Lifeline (call or text)' : 'Línea de Suicidio y Crisis (llama o escribe)'}<br />
                741741 {isEn ? 'Crisis Text Line (text HOME)' : 'Línea de Crisis por Texto (escribe HOME)'}<br />
                1-800-854-7771 LA County ACCESS<br />
                {isEn ? 'If there is immediate danger, call 911.' : 'Si hay peligro inmediato, llame al 911.'}
              </p>
            </div>
          )}

          { (hasSuicidalIdeation || hasSevereSymptoms) && (
            <div className="p-8 md:p-10 text-white text-center print:hidden" style={{ background: hasSuicidalIdeation ? `linear-gradient(135deg, ${BRAND.red}, #b91c1c)` : `linear-gradient(135deg, ${BRAND.orange}, #e65100)` }}>
              <h3 className="font-display text-4xl mb-3 tracking-wide">{t.crisisTitle}</h3>
              <p className="font-accent font-medium text-lg opacity-95 mb-8 max-w-sm mx-auto leading-tight">{t.crisisSub}</p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <ActionButton
                  onClick={() => window.location.href = 'tel:988'}
                  className="shadow-2xl px-10 border-transparent"
                  noDot
                  color={BRAND.blue}
                >
                  <span className="text-white text-lg">{t.call988}</span>
                </ActionButton>
                <ActionButton
                  onClick={() => window.location.href = 'sms:741741&body=HELLO'}
                  className="!bg-white/20 !border-white/30 !text-white hover:!bg-white/30"
                  noDot
                >
                  <span className="text-white text-sm">Text HOME to 741741</span>
                </ActionButton>
              </div>
              {/* Opt-in outreach form, only shown on severe/suicidal results */}
              {connectSubmitted ? (
                <p className="mt-6 text-white/90 text-sm font-medium text-center print:hidden">
                  {state.language === 'es'
                    ? 'Listo. Alguien del equipo de HMC se pondra en contacto contigo pronto.'
                    : 'Done. Someone from the HMC team will follow up with you soon.'}
                </p>
              ) : connectError ? (
                // A failed request for help must not be a dead end: a number to call and a way back.
                <div role="alert" className="mt-6 text-white text-sm font-medium text-center print:hidden space-y-3">
                  <p>
                    {state.language === 'es'
                      ? 'No pudimos enviar tu solicitud. Llámanos al'
                      : 'We could not send your request. Call us at'}{' '}
                    <a href="tel:+13239904325" className="underline font-bold">(323) 990-4325</a>
                    {state.language === 'es' ? '. Si necesitas apoyo ahora, llama o envía un texto al ' : '. If you need support now, call or text '}
                    <a href="tel:988" className="underline font-bold">988</a>.
                  </p>
                  <button
                    onClick={() => { setConnectError(false); setConnectFormVisible(true); }}
                    className="underline underline-offset-4"
                  >
                    {state.language === 'es' ? 'Intentar de nuevo' : 'Try again'}
                  </button>
                </div>
              ) : !connectFormVisible ? (
                <button
                  onClick={() => setConnectFormVisible(true)}
                  className="mt-6 w-full max-w-xs mx-auto block text-white/90 text-sm font-medium underline underline-offset-4 hover:text-white transition-colors print:hidden"
                >
                  {state.language === 'es' ? 'Quiero que alguien de HMC me contacte' : 'I want someone from HMC to reach out to me'}
                </button>
              ) : (
                <div className="mt-6 mx-auto w-full max-w-sm bg-white/15 rounded-2xl p-5 print:hidden">
                  <p className="text-white font-semibold text-sm mb-3">
                    {state.language === 'es' ? 'Como podemos contactarte?' : 'How can we reach you?'}
                  </p>
                  <label className="sr-only" htmlFor="connect-name">
                    {state.language === 'es' ? 'Tu nombre (opcional)' : 'Your name (optional)'}
                  </label>
                  <input
                    id="connect-name"
                    type="text"
                    value={connectName}
                    onChange={e => setConnectName(e.target.value)}
                    placeholder={state.language === 'es' ? 'Tu nombre (opcional)' : 'Your name (optional)'}
                    className="w-full mb-2 px-4 py-2.5 rounded-xl text-stone-800 text-sm font-medium outline-none focus:ring-2 focus:ring-white/50"
                  />
                  <label className="sr-only" htmlFor="connect-contact">
                    {state.language === 'es' ? 'Correo o telefono (requerido)' : 'Email or phone (required)'}
                  </label>
                  <input
                    id="connect-contact"
                    type="text"
                    value={connectContact}
                    onChange={e => setConnectContact(e.target.value)}
                    placeholder={state.language === 'es' ? 'Correo o telefono (requerido)' : 'Email or phone (required)'}
                    className="w-full mb-3 px-4 py-2.5 rounded-xl text-stone-800 text-sm font-medium outline-none focus:ring-2 focus:ring-white/50"
                  />
                  <p className="text-white/70 text-xs mb-2 leading-snug">
                    {state.language === 'es'
                      ? 'Al enviar, aceptas que tu nombre e informacion de contacto sera compartida con el personal de Health Matters Clinic para hacer seguimiento con apoyo.'
                      : 'By submitting, you agree that your name and contact information will be shared with Health Matters Clinic staff to follow up with support.'}
                  </p>
                  <button
                    onClick={handleConnectSubmit}
                    disabled={!connectContact.trim() || connectSubmitting}
                    className="w-full py-2.5 rounded-xl bg-white text-stone-800 font-bold text-sm disabled:opacity-50 hover:bg-white/90 transition-colors"
                  >
                    {connectSubmitting
                      ? (state.language === 'es' ? 'Enviando...' : 'Sending...')
                      : (state.language === 'es' ? 'Si, contactenme' : 'Yes, reach out to me')}
                  </button>
                </div>
              )}
            </div>
          )}

          {isCaregiver && (
            <div className="p-6 md:p-8 text-center print:hidden border-b border-stone-100" style={{ background: `linear-gradient(135deg, ${BRAND.blue}10, ${BRAND.blue}05)` }}>
              <p className="text-[10px] font-bold uppercase tracking-wide mb-1" style={{ color: BRAND.blue }}>
                {(t as any).caregiverBannerTitle || 'You\u2019re taking care of someone you love.'}
              </p>
              <p className="text-xs text-stone-500 font-medium">
                {(t as any).caregiverBannerSub || 'That takes strength. Your wellbeing matters too \u2014 we\u2019ve included support for you below.'}
              </p>
            </div>
          )}

          <div className="p-8 md:p-10 text-center border-b border-stone-100" style={{ background: 'linear-gradient(180deg, #f5f5f0, white)' }}>
            <h1 className="font-display text-5xl text-stone-800 mb-2 tracking-wide">{t.resultsHeader}</h1>
            <p className="text-stone-500 font-medium uppercase tracking-wide text-[10px]">{t.subtitle}</p>
          </div>

          <div className="p-8 md:p-10 space-y-10">
            <div className="bg-stone-50 p-7 md:p-8 rounded-[1.75rem] border border-stone-100 shadow-sm">
              <p className="text-sm text-stone-500 font-medium leading-relaxed mb-6 pb-5 border-b border-stone-200">
                {isEn
                  ? 'Your responses were measured across two areas, how you\'ve been feeling emotionally, and how much stress or worry you\'ve been carrying. These are two different things that often affect each other.'
                  : 'Tus respuestas fueron medidas en dos áreas: cómo te has sentido emocionalmente, y cuánto estrés o preocupación has cargado. Son dos cosas distintas que a menudo se afectan mutuamente.'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="pb-6 sm:pb-0 border-b sm:border-b-0 sm:border-r border-stone-200 sm:pr-6">
                  <div className="flex items-start gap-3 mb-3">
                    <div className="w-2.5 h-2.5 rounded-full mt-1 flex-shrink-0" style={{ backgroundColor: BRAND.pink }}></div>
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: BRAND.pink }}>
                        {isEn ? 'Mood & Depression' : 'Estado de Ánimo y Depresión'}
                      </h4>
                      <p className="text-[11px] text-stone-400 font-medium uppercase tracking-wide mt-0.5">
                        {isEn ? 'PHQ-9 · Day-to-day mood' : 'PHQ-9 · Estado de ánimo diario'}
                      </p>
                    </div>
                  </div>
                  {/* Item 9 lives in the PHQ-9, so the safety copy belongs on this card.
                      The band label is correct arithmetic, but a person who reports thoughts
                      of self-harm and nothing else scores 1/27, and "Doing Alright" over that
                      reads as permission to ignore it. Headline and body both give way. */}
                  <div
                    className="font-display text-3xl mb-2 tracking-wide"
                    style={{ color: hasSuicidalIdeation ? BRAND.red : undefined }}
                  >
                    {hasSuicidalIdeation ? t.safetyResultHeadline : phq.label}
                  </div>
                  <p
                    className={`font-accent leading-relaxed text-sm mb-3 ${hasSuicidalIdeation ? 'font-bold text-stone-800' : 'font-medium text-stone-600'}`}
                  >
                    {hasSuicidalIdeation ? t.safetyResultBody : phq.recommendation}
                  </p>
                  {phq.score > 0 && (
                    <div className="p-3 bg-white rounded-xl border border-stone-100">
                      <span className="text-[11px] font-medium uppercase tracking-wide block mb-1" style={{ color: BRAND.blue }}>{t.clinicalInterpretation}</span>
                      <p className="text-xs text-stone-500 italic font-medium leading-relaxed">"{phq.clinicalTranslation}{hasSuicidalIdeation ? t.safetyClinicalSuffix : ''}"</p>
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-start gap-3 mb-3">
                    <div className="w-2.5 h-2.5 rounded-full mt-1 flex-shrink-0" style={{ backgroundColor: BRAND.orange }}></div>
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: BRAND.orange }}>
                        {isEn ? 'Anxiety & Stress' : 'Ansiedad y Estrés'}
                      </h4>
                      <p className="text-[11px] text-stone-400 font-medium uppercase tracking-wide mt-0.5">
                        {isEn ? 'GAD-7 · Worry & tension' : 'GAD-7 · Preocupación y tensión'}
                      </p>
                    </div>
                  </div>
                  <div className="font-display text-3xl text-stone-800 mb-2 tracking-wide">{gad.label}</div>
                  <p className="font-accent text-stone-600 leading-relaxed font-medium text-sm mb-3">{gad.recommendation}</p>
                  {gad.score > 0 && (
                    <div className="p-3 bg-white rounded-xl border border-stone-100">
                      <span className="text-[11px] font-medium uppercase tracking-wide block mb-1" style={{ color: BRAND.blue }}>{t.clinicalInterpretation}</span>
                      <p className="text-xs text-stone-500 italic font-medium leading-relaxed">"{gad.clinicalTranslation}"</p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="p-7 md:p-8 rounded-[1.75rem] border-2 border-stone-200 bg-stone-50/50 flex flex-col items-center text-center gap-5 print:hidden">
                <div>
                   <h3 className="font-display text-3xl text-stone-800 mb-1 tracking-wide">{t.calmKitTitle}</h3>
                   <p className="font-accent text-stone-600 font-medium text-sm">{t.calmKitSub}</p>
                </div>
                <ActionButton
                  href="https://calmkit.healthmatters.clinic"
                  className="w-full sm:w-auto px-12"
                  color={BRAND.blue}
                >
                   {t.calmKitBtn}
                </ActionButton>
            </div>

            <div className="p-7 md:p-8 rounded-[1.75rem] text-white shadow-xl overflow-hidden" style={{ background: `linear-gradient(135deg, #1a1a1a, ${BRAND.blueDark})` }}>
              <h3 className="font-display text-2xl mb-4 tracking-wide">{t.doctorSpeakHeader}</h3>
              <p className="opacity-60 text-sm mb-6 leading-relaxed font-medium">{t.doctorSpeakIntro}</p>
              <div className="bg-white/5 p-5 rounded-2xl border border-white/10 backdrop-blur mb-5">
                <p className="text-[10px] font-medium uppercase mb-2 tracking-wide" style={{ color: BRAND.yellow }}>{t.patientAdvocacyScript}</p>
                <p className="text-sm font-medium leading-relaxed italic opacity-90">{scriptText}</p>
              </div>
              {/* Provider Letter */}
              {!showProviderLetter ? (
                <button
                  onClick={() => setShowProviderLetter(true)}
                  className="w-full py-3.5 rounded-xl border border-white/20 bg-white/10 hover:bg-white/20 text-white text-xs font-bold uppercase tracking-wide transition-all flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path></svg>
                  {(t as any).providerLetterBtn || 'Share with My Doctor'}
                </button>
              ) : (
                <div className="bg-white/10 rounded-xl border border-white/20 overflow-hidden">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-white/80">
                      {(t as any).providerLetterTitle || 'For Your Healthcare Provider'}
                    </h4>
                    <button onClick={() => setShowProviderLetter(false)} className="text-white/50 hover:text-white/80 transition-colors text-xs uppercase font-bold">
                      {(t as any).providerLetterClose || 'Close'}
                    </button>
                  </div>
                  <div className="p-4">
                    <p className="text-[11px] text-white/60 mb-3 leading-relaxed">
                      {(t as any).providerLetterIntro || 'Hand this to your doctor, therapist, or case manager.'}
                    </p>
                    <pre className="text-[11px] text-white/90 leading-relaxed whitespace-pre-wrap font-mono bg-black/20 rounded-lg p-4 mb-4 overflow-auto max-h-64">
                      {providerLetterText}
                    </pre>
                    <div className="flex gap-2">
                      <button
                        onClick={copyProviderLetter}
                        className="flex-1 py-3 rounded-xl text-xs font-bold uppercase tracking-wide transition-all"
                        style={{ background: letterCopied ? '#16a34a' : BRAND.blue }}
                      >
                        {letterCopied
                          ? ((t as any).providerLetterCopied || 'Copied')
                          : ((t as any).providerLetterCopy || 'Copy Letter')}
                      </button>
                    </div>
                    <p className="text-[9px] text-white/40 mt-3 leading-relaxed">
                      {(t as any).providerLetterDisclaimer || 'Screening summary only, not a clinical diagnosis.'}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Bias-aware context note */}
            <div className="p-4 rounded-2xl bg-stone-100/80 border border-stone-200">
              <p className="text-xs text-stone-600 italic leading-relaxed text-center">
                {(t as any).biasNote || 'Note: These scores reflect patterns, not a diagnosis. High scores can also reflect real-life stressors. This tool is a starting point for conversation, not a verdict.'}
              </p>
            </div>

            {/* Caregiver resources */}
            {isCaregiver && (
              <div className="p-7 md:p-8 rounded-[1.75rem] border-2 border-stone-200 bg-stone-50/50" style={{ borderColor: `${BRAND.blue}30` }}>
                <h3 className="font-display text-2xl text-stone-800 mb-2 tracking-wide">
                  {(t as any).caregiverResultsTitle || 'For You, the Caregiver'}
                </h3>
                <p className="text-sm text-stone-500 font-medium mb-5">
                  {(t as any).caregiverResultsSub || 'You are doing everything right by checking in.'}
                </p>
                <div className="space-y-3">
                  {/* HMC programs first */}
                  {[
                    { label: (t as any).caregiverHmcUnstoppable || 'HMC Unstoppable. Free wellness workshops and community meetups', sub: isEn ? 'HMC Program' : 'Programa HMC', href: 'https://unstoppable.healthmatters.clinic' },
                    { label: (t as any).caregiverHmcPodcast || 'Unboxed on Mental Health. A podcast for caregivers and families', sub: isEn ? 'HMC Program' : 'Programa HMC', href: 'https://www.healthmatters.clinic/podcast' },
                    { label: (t as any).caregiverHmcReferral || 'HMC Referral Support. Call (323) 990-4325', sub: isEn ? 'Free · Confidential' : 'Gratis · Confidencial', href: 'tel:3239904325' },
                  ].map((r, i) => (
                    <a key={`hmc-${i}`} href={r.href} target={r.href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer"
                      className="flex items-center justify-between p-4 bg-white rounded-xl border-2 text-sm font-medium text-stone-700 hover:shadow-sm transition-all"
                      style={{ borderColor: `${BRAND.blue}30` }}>
                      <span>{r.label}</span>
                      {r.sub && <span className="text-[10px] font-bold ml-2 uppercase tracking-wide flex-shrink-0" style={{ color: BRAND.blue }}>{r.sub}</span>}
                    </a>
                  ))}
                  <p className="text-[10px] text-stone-400 font-bold uppercase tracking-widest pt-1 pb-1">{isEn ? 'Additional Community Resources' : 'Recursos Comunitarios Adicionales'}</p>
                  {/* Community resources */}
                  {[
                    { label: (t as any).caregiverNami || 'NAMI Family Support Group, free, peer-led', sub: 'namioc.org' },
                    { label: (t as any).caregiverHelpline || 'NAMI Helpline: 1-800-950-NAMI (6264)', sub: '' },
                    { label: (t as any).caregiverAccess || 'LA County DMH Family Resource Centers: 1-800-854-7771', sub: isEn ? '24/7' : '24/7' },
                  ].map((r, i) => (
                    <div key={`ext-${i}`} className="p-4 bg-white rounded-xl border border-stone-100 text-sm font-medium text-stone-700">
                      {r.label}
                      {r.sub && <span className="text-[10px] text-stone-400 ml-2 uppercase tracking-wide">{r.sub}</span>}
                    </div>
                  ))}
                  <p className="text-xs text-stone-400 italic pt-1">
                    {(t as any).caregiverRespite || 'Caregiver burnout is real. You deserve rest too.'}
                  </p>
                </div>
              </div>
            )}

            {/* HMC Community Connection, single unified opt-in */}
            {!isAlreadyOptedIn ? (
              <div className="p-8 rounded-[2rem] bg-stone-50 border border-stone-100 shadow-sm space-y-5 print:hidden">
                <h3 className="text-lg font-medium text-stone-800 tracking-tight uppercase">{t.gpCommunityTitle}</h3>
                <label className={`flex items-center gap-4 p-5 rounded-2xl cursor-pointer transition-all border ${isAlreadyOptedIn ? 'bg-white border-stone-400 shadow-md' : 'bg-white border-stone-100 hover:border-stone-400'}`}>
                  <input
                    type="checkbox"
                    checked={isAlreadyOptedIn}
                    onChange={e => {
                      updateGamePlan('smsOptIn', e.target.checked);
                      updateGamePlan('appOptIn', e.target.checked);
                      if (e.target.checked) { handleOptInSubmit('sms'); handleOptInSubmit('app'); }
                    }}
                    className="w-5 h-5 flex-shrink-0"
                    style={{ accentColor: BRAND.blue }}
                  />
                  <div className="flex flex-col text-left">
                    <span className="text-sm font-bold text-stone-800">{(t as any).hmcConnectLabel || 'Stay Connected with HMC'}</span>
                    <span className="text-xs text-stone-500 font-medium mt-0.5">{(t as any).hmcConnectConsent || 'Get wellness check-ins, priority support & community updates'}</span>
                  </div>
                </label>
                <p className="text-[10px] text-stone-400 leading-relaxed">
                  {isEn
                    ? 'By checking this box, you agree to receive recurring wellness text messages from Health Matters Clinic. Msg frequency varies. Msg & data rates may apply. Reply STOP to cancel, HELP for help. View our Privacy Policy at healthmatters.clinic/privacy.'
                    : 'Al marcar esta casilla, acepta recibir mensajes de texto de bienestar recurrentes de Health Matters Clinic. La frecuencia varía. Se pueden aplicar tarifas de msg y datos. Responda STOP para cancelar, HELP para ayuda.'}
                </p>
              </div>
            ) : (
              <div className="p-10 rounded-[2rem] bg-stone-50 border border-stone-200 shadow-inner text-center print:hidden flex flex-col items-center gap-2">
                <div className="w-12 h-12 rounded-full bg-green-500 text-white flex items-center justify-center mb-2"><svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"></path></svg></div>
                <h3 className="text-xl font-medium text-stone-800 tracking-tight uppercase">{t.connectedMessage}</h3>
                <p className="text-stone-500 font-bold text-xs max-w-xs">{t.thanksSubscribing}</p>
              </div>
            )}

            <div className="space-y-6 pt-10 border-t border-stone-100 print:hidden">
               <h2 className="font-display text-3xl text-stone-800 text-center mb-6 tracking-wide">{t.communityHeader}</h2>

               <div className="grid gap-4">
                  <a href="https://eventfinder.healthmatters.clinic" target="_blank" rel="noopener noreferrer" className="flex flex-col items-center justify-center gap-3 p-8 md:p-10 rounded-2xl hover:shadow-lg transition-all group text-center border-2 border-transparent" style={{ background: `linear-gradient(135deg, ${BRAND.blue}08, ${BRAND.blue}15)`, borderColor: `${BRAND.blue}20` }}>
                    <h4 className="font-display text-3xl text-stone-800 leading-none tracking-wide">{t.eventLink}</h4>
                    <p className="text-stone-500 text-[10px] font-medium uppercase tracking-wide">{t.communitySub}</p>
                  </a>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button onClick={startGamePlan} className="p-5 bg-white border border-stone-100 rounded-2xl hover:border-stone-300 hover:shadow-md shadow-sm transition-all text-left group w-full h-full">
                       <h4 className="font-medium text-stone-800 group-hover:text-stone-900 mb-1 uppercase tracking-tight text-sm">{t.gamePlanBtn}</h4>
                       <p className="text-[10px] text-stone-400 font-medium uppercase tracking-wide">{t.gamePlanSub}</p>
                    </button>

                    <a href="https://directory.healthmatters.clinic" target="_blank" rel="noopener noreferrer" className="p-5 bg-white border border-stone-100 rounded-2xl hover:border-stone-300 hover:shadow-md shadow-sm transition-all">
                       <h4 className="font-medium text-stone-800 mb-1 uppercase tracking-tight text-sm">{t.resourceBtn}</h4>
                       <p className="text-[10px] text-stone-400 font-medium uppercase tracking-wide">{t.resourceSub}</p>
                    </a>
                    <a href="https://www.healthmatters.clinic/podcast" target="_blank" rel="noopener noreferrer" className="p-5 bg-white border border-stone-100 rounded-2xl hover:border-stone-300 hover:shadow-md shadow-sm transition-all">
                       <h4 className="font-medium text-stone-800 mb-1 uppercase tracking-tight text-sm">{t.podcastBtn}</h4>
                       <p className="text-[10px] text-stone-400 font-medium uppercase tracking-wide">{t.podcastSub}</p>
                    </a>
                    <a href="https://www.healthmatters.clinic/blog" target="_blank" rel="noopener noreferrer" className="p-5 bg-white border border-stone-100 rounded-2xl hover:border-stone-300 hover:shadow-md shadow-sm transition-all">
                       <h4 className="font-medium text-stone-800 mb-1 uppercase tracking-tight text-sm">{t.blogBtn}</h4>
                       <p className="text-[10px] text-stone-400 font-medium uppercase tracking-wide">{t.blogSub}</p>
                    </a>
                  </div>
               </div>

               <div className="flex flex-col sm:flex-row gap-3 pt-8">
                  <ActionButton onClick={restart} variant="outline" className="flex-1" icon={<RestartIcon />}>
                    {t.restart}
                  </ActionButton>
                  <ActionButton onClick={handleDownload} variant="outline" className="flex-1" icon={<DownloadIcon />}>
                    {t.downloadResults}
                  </ActionButton>
                  <ActionButton onClick={isSharing ? undefined : handleShare} className="flex-1" color={shareCopied ? '#16a34a' : isSharing ? BRAND.blueDark : BRAND.blue} icon={isSharing || shareCopied ? undefined : <ShareIcon />}>
                    {shareCopied ? (isEn ? 'Link Copied' : 'Enlace copiado') : isSharing ? (isEn ? 'Sharing…' : 'Compartiendo…') : t.share}
                  </ActionButton>
               </div>
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  if (state.section === 'game-plan') {
    const step = state.gamePlanStep;
    // Root-cause fix: step 4 of the game-plan flow referenced `isEn` which was
    // only declared inside the `results` and `handleDownload` blocks, so when a
    // user reached step 4 without already being opted in, React threw a
    // ReferenceError ("isEn is not defined") on render and the whole tree went
    // blank. Declare it here so the SMS consent copy renders correctly.
    const isEn = state.language === Language.EN;
    // Defensive: even though sanitizeRestoredState should guarantee shape, an
    // older saved state or programmer error elsewhere could leave a nested
    // gamePlan field undefined. Build a safe view-model here so the render
    // tree never accesses .name / .phone / .includes on undefined.
    const gp = {
      ...EMPTY_GAME_PLAN,
      ...(state.gamePlan || {}),
      tools: Array.isArray(state.gamePlan?.tools) ? state.gamePlan.tools : [],
      contact1: state.gamePlan?.contact1 || { name: '', phone: '' },
      contact2: state.gamePlan?.contact2 || { name: '', phone: '' },
      therapist: state.gamePlan?.therapist || { name: '', phone: '' },
    };
    return (
      <Layout state={state} restart={restart} toggleLanguage={toggleLanguage}>
        <div className="w-full max-w-2xl bg-white rounded-[2.5rem] shadow-xl border border-stone-100 p-8 md:p-12" style={{ animation: 'fadeSlideUp 0.4s ease-out' }}>
           <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
           <span className="text-[10px] font-medium uppercase tracking-wide mb-4 block" style={{ color: BRAND.blue }}>{t.gpPart} {step}: {t.gpStrategy}</span>

           {step === 1 && (
             <div className="space-y-8">
               <h2 className="font-display text-4xl text-stone-800 tracking-wide">{t.gpInventoryTitle}</h2>
               <div className="space-y-4">
                 <label className="block text-sm font-bold text-stone-600">{t.gpGroundingLabel}</label>
                 <textarea value={gp.grounding} onChange={e => updateGamePlan('grounding', e.target.value)} className="w-full p-4 border border-stone-200 rounded-2xl focus:border-[#233dff] focus:ring-2 focus:ring-[#233dff]/30 h-24 outline-none transition-all font-['Inter'] font-bold text-base" placeholder={t.gpGroundingPlaceholder} />
               </div>
               <div className="space-y-4">
                 <label className="block text-sm font-bold text-stone-600">{t.gpToolsLabel}</label>
                 <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                   {TOOL_OPTIONS.map(opt => (
                     <button key={opt.id} onClick={() => toggleGamePlanTool(opt.id)} className={`p-4 text-left rounded-xl border transition-all font-bold text-xs ${gp.tools.includes(opt.id) ? 'bg-black text-white border-black' : 'bg-white text-stone-700 border-stone-100 hover:border-stone-400'}`}>{opt.label[state.language]}</button>
                   ))}
                 </div>
               </div>
             </div>
           )}

           {step === 2 && (
             <div className="space-y-8">
               <h2 className="font-display text-4xl text-stone-800 tracking-wide">{t.gpStabilizeTitle}</h2>
               <div className="space-y-4">
                 <label className="block text-sm font-bold text-stone-600">{t.gpContactsLabel}</label>
                 <input type="text" value={gp.contact1.name} onChange={e => updateGamePlanNested('contact1', 'name', e.target.value)} placeholder={`${t.gpNamePlaceholder} 1`} className="w-full p-4 border border-stone-200 rounded-2xl mb-2 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" />
                 <input type="tel" value={gp.contact1.phone} onChange={e => updateGamePlanNested('contact1', 'phone', e.target.value)} placeholder={t.gpPhonePlaceholder} className="w-full p-4 border border-stone-200 rounded-2xl mb-4 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" />

                 <input type="text" value={gp.contact2.name} onChange={e => updateGamePlanNested('contact2', 'name', e.target.value)} placeholder={`${t.gpNamePlaceholder} 2`} className="w-full p-4 border border-stone-200 rounded-2xl mb-2 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" />
                 <input type="tel" value={gp.contact2.phone} onChange={e => updateGamePlanNested('contact2', 'phone', e.target.value)} placeholder={t.gpPhonePlaceholder} className="w-full p-4 border border-stone-200 rounded-2xl font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" />
               </div>
               <div className="space-y-4 pt-4 border-t border-stone-100">
                 <label className="block text-sm font-bold text-stone-600">{t.gpTherapistLabel}</label>
                 <input type="text" value={gp.therapist.name} onChange={e => updateGamePlanNested('therapist', 'name', e.target.value)} placeholder={t.gpTherapistPlaceholder} className="w-full p-4 border border-stone-200 rounded-2xl mb-2 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" />
                 <input type="tel" value={gp.therapist.phone} onChange={e => updateGamePlanNested('therapist', 'phone', e.target.value)} placeholder={t.gpPhonePlaceholder} className="w-full p-4 border border-stone-200 rounded-2xl font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" />
               </div>
               <div className="p-5 rounded-2xl border-2 border-dashed" style={{ borderColor: `${BRAND.red}40`, background: `${BRAND.red}08` }}>
                 <h4 className="text-[10px] font-medium uppercase tracking-wide mb-3" style={{ color: BRAND.red }}>{t.gpCrisisNote}</h4>
                 <div className="space-y-2 text-sm font-bold text-stone-700">
                   <p>988 Suicide & Crisis Lifeline</p>
                   <p>741741 Crisis Text Line</p>
                   <p>1-800-854-7771 LA County ACCESS</p>
                   <p>1-888-624-4752 CHIRLA</p>
                 </div>
               </div>
             </div>
           )}

           {step === 3 && (
             <div className="space-y-8">
               <h2 className="font-display text-4xl text-stone-800 tracking-wide">{t.gpResetTitle}</h2>
               <div className="space-y-4">
                 <label className="block text-sm font-bold text-stone-600">{t.gpPlaylistLabel}</label>
                 <textarea value={gp.playlist} onChange={e => updateGamePlan('playlist', e.target.value)} className="w-full p-4 border border-stone-200 rounded-2xl h-20 mb-4 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" placeholder={t.gpPlaylistPlaceholder} />
                 <label className="block text-sm font-bold text-stone-600">{t.gpCreativePlaceholder}</label>
                 <textarea value={gp.creative} onChange={e => updateGamePlan('creative', e.target.value)} className="w-full p-4 border border-stone-200 rounded-2xl h-20 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" placeholder={t.gpCreativePlaceholder} />
               </div>
             </div>
           )}

           {step === 4 && (
             <div className="space-y-8">
               <h2 className="font-display text-4xl text-stone-800 tracking-wide">{t.gpReconnectTitle}</h2>
               <div className="space-y-4">
                 <label className="block text-sm font-bold text-stone-600">{t.gpForwardLabel}</label>
                 <textarea value={gp.forward} onChange={e => updateGamePlan('forward', e.target.value)} className="w-full p-4 border border-stone-200 rounded-2xl h-24 mb-4 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" placeholder={t.gpForwardPlaceholder} />

                 <label className="block text-sm font-bold text-stone-600">{t.gpMessageLabel}</label>
                 <textarea value={gp.message} onChange={e => updateGamePlan('message', e.target.value)} className="w-full p-4 border border-stone-200 rounded-2xl h-24 font-bold text-base outline-none focus:ring-2 focus:ring-[#233dff]/30 focus:border-[#233dff] transition-all" placeholder={t.gpMessagePlaceholder} />
               </div>
               
               {!(gp.smsOptIn || gp.appOptIn) && (
               <div className="pt-6 border-t border-stone-100 space-y-4">
                 <h3 className="text-sm font-medium text-stone-800 uppercase tracking-wide">{t.gpCommunityTitle}</h3>
                 <label className={`flex items-center gap-4 p-5 rounded-2xl cursor-pointer transition-all border ${(gp.smsOptIn || gp.appOptIn) ? 'bg-white border-stone-400 shadow-md' : 'bg-stone-50 border-stone-100 hover:border-stone-400'}`}>
                   <input
                     type="checkbox"
                     checked={gp.smsOptIn || gp.appOptIn}
                     onChange={e => {
                       updateGamePlan('smsOptIn', e.target.checked);
                       updateGamePlan('appOptIn', e.target.checked);
                       if (e.target.checked) { handleOptInSubmit('sms'); handleOptInSubmit('app'); }
                     }}
                     className="w-5 h-5 flex-shrink-0"
                     style={{ accentColor: BRAND.blue }}
                   />
                   <div className="flex flex-col text-left">
                     <span className="text-sm font-bold text-stone-800">{(t as any).hmcConnectLabel || 'Stay Connected with HMC'}</span>
                     <span className="text-xs text-stone-500 font-medium mt-0.5">{(t as any).hmcConnectConsent || 'Get wellness check-ins, priority support & community updates'}</span>
                   </div>
                 </label>
                 <p className="text-[10px] text-stone-400 leading-relaxed">
                   {isEn
                     ? 'By checking this box, you agree to receive recurring wellness text messages from Health Matters Clinic. Msg frequency varies. Msg & data rates may apply. Reply STOP to cancel, HELP for help. View our Privacy Policy at healthmatters.clinic/privacy.'
                     : 'Al marcar esta casilla, acepta recibir mensajes de texto de bienestar recurrentes de Health Matters Clinic. La frecuencia varía. Se pueden aplicar tarifas de msg y datos. Responda STOP para cancelar, HELP para ayuda.'}
                 </p>
               </div>
               )}
             </div>
           )}

           <div className="flex gap-4 mt-12">
             {step > 1 && (
               <ActionButton variant="outline" onClick={() => setState(s => ({ ...s, gamePlanStep: s.gamePlanStep - 1 }))} className="flex-1 uppercase text-xs" icon={<RestartIcon />}>{t.back}</ActionButton>
             )}
             <ActionButton onClick={() => {
               if (step < 4) setState(s => ({ ...s, gamePlanStep: s.gamePlanStep + 1 }));
               else setState(s => ({ ...s, section: 'game-plan-results' }));
             }} className="flex-[2] uppercase text-xs" color={BRAND.blue}>{step < 4 ? t.gpContinue : t.finish}</ActionButton>
           </div>
        </div>
      </Layout>
    );
  }

  if (state.section === 'game-plan-results') {
    // Defensive view-model, same rationale as in the game-plan section above.
    const gp = {
      ...EMPTY_GAME_PLAN,
      ...(state.gamePlan || {}),
      tools: Array.isArray(state.gamePlan?.tools) ? state.gamePlan.tools : [],
      contact1: state.gamePlan?.contact1 || { name: '', phone: '' },
      contact2: state.gamePlan?.contact2 || { name: '', phone: '' },
      therapist: state.gamePlan?.therapist || { name: '', phone: '' },
    };
    return (
      <Layout state={state} restart={restart} toggleLanguage={toggleLanguage} hideProgress>
        <div className="w-full max-w-2xl bg-white rounded-[2.5rem] shadow-2xl border border-stone-100 overflow-hidden print:shadow-none print:border print:border-stone-200 print:rounded-[1rem]" style={{ animation: 'fadeSlideUp 0.5s ease-out' }}>
           <style>{`@keyframes fadeSlideUp { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }`}</style>
           <div className="p-10 md:p-12 text-center text-white border-b border-stone-200" style={{ background: `linear-gradient(135deg, #1a1a1a, ${BRAND.blueDark})` }}>
              <h1 className="font-display text-5xl tracking-wide mb-2">{t.gpResultsHeader}</h1>
              <p className="font-medium text-[10px] uppercase tracking-wide" style={{ color: BRAND.yellow }}>{t.gpResultsSub} &middot; {new Date().toLocaleDateString()}</p>
           </div>
           <div className="p-10 space-y-8 text-sm">
              <p className="font-accent text-stone-500 text-center text-sm font-medium leading-relaxed italic">{t.gpResultsIntro}</p>

              <div className="p-6 bg-stone-50 rounded-2xl border border-stone-200 shadow-sm">
                <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-2 tracking-wide">{t.gpResultsGrounding}</h4>
                <p className="text-stone-800 font-bold italic">"{gp.grounding || t.gpResultsGroundingText}"</p>
              </div>

              {gp.tools.length > 0 && (
                <div className="p-6 bg-stone-50 rounded-2xl border border-stone-200 shadow-sm">
                  <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-3 tracking-wide">{t.gpResultsTools}</h4>
                  <div className="flex flex-wrap gap-2">
                    {gp.tools.map(id => {
                      const tool = TOOL_OPTIONS.find(o => o.id === id);
                      return tool ? <span key={id} className="px-3 py-1.5 bg-black text-white rounded-full text-xs font-bold">{tool.label[state.language]}</span> : null;
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-6 border border-stone-100 rounded-2xl shadow-sm bg-white">
                   <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-3 tracking-wide">{t.gpResultsEmergency}</h4>
                   <p className="font-bold text-stone-800 mb-0.5">{gp.contact1.name || t.gpResultsPrimary}</p>
                   <p className="text-stone-500 mb-3 font-bold">{gp.contact1.phone || '---'}</p>
                   <p className="font-bold text-stone-800 mb-0.5">{gp.contact2.name || t.gpResultsSecondary}</p>
                   <p className="text-stone-500 font-bold">{gp.contact2.phone || '---'}</p>
                </div>
                {(gp.therapist.name || gp.therapist.phone) && (
                  <div className="p-6 border border-stone-100 rounded-2xl shadow-sm bg-white">
                     <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-3 tracking-wide">{t.gpResultsTherapist}</h4>
                     <p className="font-bold text-stone-800 mb-0.5">{gp.therapist.name}</p>
                     <p className="text-stone-500 font-bold">{gp.therapist.phone || '---'}</p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {gp.playlist && (
                  <div className="p-6 border border-stone-100 rounded-2xl shadow-sm bg-white">
                    <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-2 tracking-wide">{t.gpResultsPlaylist}</h4>
                    <p className="text-stone-800 font-bold">{gp.playlist}</p>
                  </div>
                )}
                {gp.creative && (
                  <div className="p-6 border border-stone-100 rounded-2xl shadow-sm bg-white">
                    <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-2 tracking-wide">{t.gpResultsCreative}</h4>
                    <p className="text-stone-800 font-bold">{gp.creative}</p>
                  </div>
                )}
              </div>

              {gp.forward && (
                <div className="p-6 bg-stone-50 rounded-2xl border border-stone-200 shadow-sm">
                  <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-2 tracking-wide">{t.gpResultsLookingForward}</h4>
                  <p className="text-stone-800 font-bold">{gp.forward}</p>
                </div>
              )}

              <div className="pt-8 border-t border-stone-100">
                 <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-2 tracking-wide">{t.gpResultsMessage}</h4>
                 <p className="text-xl font-medium text-stone-800 leading-tight">"{gp.message || t.gpResultsMessageText}"</p>
              </div>

              <div className="p-5 rounded-2xl border-2 border-dashed border-stone-200 text-center print:hidden">
                 <h4 className="font-medium text-stone-400 uppercase text-[10px] mb-1 tracking-wide" style={{ color: BRAND.red }}>{t.gpCrisisNote}</h4>
                 <p className="text-sm font-bold text-stone-700">988 &middot; 741741 &middot; 1-800-854-7771</p>
              </div>

              <div className="flex flex-col sm:flex-row gap-4 pt-4 print:hidden">
                 <ActionButton
                  onClick={isSharing ? undefined : handleShare}
                  className="flex-1"
                  color={isSharing ? BRAND.blueDark : BRAND.blue}
                  icon={isSharing ? undefined : <ShareIcon />}
                 >
                    {isSharing ? (state.language === Language.EN ? 'Opening…' : 'Abriendo…') : t.sharePlan}
                 </ActionButton>
                 <ActionButton
                  href={`mailto:referrals@healthmatters.clinic?subject=${encodeURIComponent('Wellness Check Referral Request')}&body=${encodeURIComponent(`Hi HMC Team,\n\nI completed a wellness screening and would like to connect with support.\n\nSupport contacts: ${gp.contact1.name || 'Not provided'} / ${gp.contact2.name || 'Not provided'}\nTherapist: ${gp.therapist.name || 'Not provided'}\nTools selected: ${(gp.tools || []).join(', ') || 'None'}\n\nPlease reach out to help me navigate next steps.\n\nThank you.`)}`}
                  variant="outline"
                  className="flex-1"
                 >
                    {t.gpBeginReferral}
                 </ActionButton>
              </div>
              <p className="text-center text-stone-400 text-[10px] font-medium uppercase tracking-wide print:hidden">{t.gpReferralSub}</p>

              <div className="text-center pt-4 print:hidden">
                 <button onClick={restart} className="text-stone-400 font-medium text-[10px] uppercase tracking-wide hover:text-stone-800 transition-colors flex items-center justify-center gap-2 mx-auto">
                    <RestartIcon /> {t.returnDashboard.toUpperCase()}
                 </button>
              </div>
           </div>
        </div>
      </Layout>
    );
  }

  return null;
};

// Wrap App in an error boundary so a render-time crash anywhere in the tree
// (e.g. game-plan building) shows a friendly fallback with a retry path
// instead of a permanent blank screen.
const AppWithBoundary: React.FC = () => (
  <GamePlanErrorBoundary>
    <App />
  </GamePlanErrorBoundary>
);

export default AppWithBoundary;
