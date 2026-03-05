// Small building blocks used on every page, so buttons and fields look and behave the same everywhere.
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export function Logo({ size = 36, label = true, dark = false }: { size?: number; label?: boolean; dark?: boolean }) {
  return (
    <span className="flex items-center gap-3">
      <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="17" fill={dark ? '#FFFFFF' : '#0D6F56'} />
        <path d="M10 11l8 15 8-15" fill="none" stroke={dark ? '#07352B' : '#FFFFFF'} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {label && <span className="wide text-lg font-bold">Vision Club</span>}
    </span>
  );
}

type Variant = 'primary' | 'dark' | 'outline' | 'ghost' | 'amber' | 'danger';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-ink',
  dark: 'bg-ink text-white hover:bg-brand-dark',
  outline: 'border-[1.5px] border-[#8FB3A7] bg-white hover:border-brand',
  ghost: 'bg-transparent text-sub hover:bg-soft',
  amber: 'bg-amber text-ink hover:brightness-95',
  danger: 'border-[1.5px] border-danger bg-white text-danger hover:bg-danger-soft',
};

export function Button({ variant = 'primary', size = 'md', className = '', busy, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; busy?: boolean }) {
  const sizes = { sm: 'min-h-9 px-3 text-[15px]', md: 'min-h-11 px-5', lg: 'min-h-[52px] px-7 text-lg' };
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex items-center justify-center gap-2 rounded-md font-semibold transition-colors ${sizes[size]} ${VARIANTS[variant]} ${className}`}
    >
      {busy && <Spinner small />}
      {children}
    </button>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${small ? 'h-4 w-4' : 'h-6 w-6'}`}
    />
  );
}

export function Loading({ text = 'Loading' }: { text?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 p-16 text-muted">
      <Spinner /> {text}
    </div>
  );
}

export function ErrorBox({ error, children }: { error?: unknown; children?: ReactNode }) {
  if (!error && !children) return null;
  return (
    <div role="alert" className="rounded-md border-l-4 border-danger bg-danger-soft px-4 py-3 text-ink">
      {children ?? (error instanceof Error ? error.message : String(error))}
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'ok'; children: ReactNode }) {
  const tones = { info: 'bg-soft border-brand', warn: 'bg-amber-soft border-amber', ok: 'bg-mint border-brand' };
  return <div role="status" className={`rounded-md border-l-4 px-4 py-3 ${tones[tone]}`}>{children}</div>;
}

const inputClass = 'min-h-12 w-full rounded-md border-[1.5px] border-line-strong bg-white px-3.5 placeholder:text-[#8AA89D] focus:border-brand';

export function Field({ label, hint, error, children, id }: { label: string; hint?: ReactNode; error?: string; children: (id: string) => ReactNode; id?: string }) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={fid} className="text-base font-semibold">{label}</label>
      {children(fid)}
      {hint && !error && <div className="text-[15px] text-muted">{hint}</div>}
      {error && <div className="text-[15px] font-medium text-danger">{error}</div>}
    </div>
  );
}

export const Input = ({ className = '', ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={`${inputClass} ${className}`} />;
export const Select = ({ className = '', ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={`${inputClass} ${className}`} />;
export const Textarea = ({ className = '', ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) =>
  <textarea {...p} className={`${inputClass} py-3 leading-normal ${className}`} />;

export function Checkbox({ label, checked, onChange, hint }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; hint?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-5 w-5 flex-none accent-brand" />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-[15px] text-muted">{hint}</span>}
      </span>
    </label>
  );
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <section className={`rounded-xl bg-white p-6 ${className}`}>{children}</section>;
}

const BADGES: Record<string, string> = {
  LIVE: 'bg-brand text-white', UPCOMING: 'bg-amber-soft text-ink', ENDED: 'bg-[#E4ECE8] text-sub',
  DRAFT: 'bg-white text-sub border border-line-strong', CANCELLED: 'bg-danger-soft text-danger', ARCHIVED: 'bg-[#E4ECE8] text-muted',
};
const PHASE_TEXT: Record<string, string> = { LIVE: 'Live now', UPCOMING: 'Upcoming', ENDED: 'Ended', DRAFT: 'Draft', CANCELLED: 'Cancelled', ARCHIVED: 'Archived' };
export function PhaseBadge({ phase }: { phase: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold ${BADGES[phase] ?? ''}`}>
      {phase === 'LIVE' && <span className="h-2 w-2 animate-pulse rounded-full bg-amber" />}
      {PHASE_TEXT[phase] ?? phase}
    </span>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(7,53,43,.62)] p-5" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title}
        className={`max-h-[90vh] w-full overflow-y-auto rounded-xl bg-white p-8 ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
        <h2 className="wide mb-4 text-2xl font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Markdown({ children, className = '' }: { children: string; className?: string }) {
  // react-markdown never runs raw HTML, so question text cannot inject scripts.
  return <div className={`md ${className}`}><ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown></div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border-2 border-dashed border-line px-6 py-12 text-center">
      <div className="wide text-lg font-bold">{title}</div>
      {children && <div className="mt-1 text-muted">{children}</div>}
    </div>
  );
}

/** Copies text to the clipboard, e.g. generated passwords. */
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  return (
    <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(text)}>{label}</Button>
  );
}
