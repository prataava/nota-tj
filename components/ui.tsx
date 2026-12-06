'use client';
/**
 * components/ui.tsx — primitif UI glassmorphism Nota TJ.
 * Aturan: tanpa emoji sebagai ikon (pakai Lucide), tanpa gradient ungu,
 * tanpa orb/glow. Btn disabled saat loading untuk cegah double-submit.
 */
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { formatIDR, parseRupiahSafe } from '@/lib/format';

export function GlassCard({
  children,
  className = '',
  accent = false,
}: {
  children: ReactNode;
  className?: string;
  accent?: boolean;
}) {
  return (
    <div className={`glass-panel ${accent ? 'glass-panel-accent' : ''} ${className}`}>{children}</div>
  );
}

type BtnVariant = 'primary' | 'ghost' | 'danger' | 'outline';

export function Btn({
  variant = 'primary',
  loading = false,
  disabled,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; loading?: boolean }) {
  const cls =
    variant === 'primary'
      ? 'btn-primary'
      : variant === 'danger'
        ? 'btn-danger'
        : variant === 'outline'
          ? 'btn-outline'
          : 'btn-ghost';
  return (
    <button
      className={`btn ${cls} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading}
      {...rest}
    >
      {loading ? 'Memproses…' : children}
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="glass-panel modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div className="glass-panel drawer-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export interface ToastItem {
  id: string;
  message: string;
  kind: 'success' | 'error' | 'info';
}

export function Toast({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="toast-wrap" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

/** Hook toast sederhana (state lokal per halaman). */
export function useToast() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const push = (message: string, kind: ToastItem['kind'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev, { id, message, kind }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  };
  return { toasts, push };
}

export function TextInput({
  label,
  className = '',
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  return (
    <label className={`field ${className}`}>
      {label ? <span className="field-label">{label}</span> : null}
      <input className="input" {...rest} />
    </label>
  );
}

/**
 * MoneyInput — input rupiah. Mengetik "111000" atau "111.000" sama-sama
 * menghasilkan 111000 (pakai parseRupiahSafe dari lib/format).
 */
export function MoneyInput({
  label,
  value,
  onChange,
  // Prefix "Rp" sudah dirender terpisah (span.money-prefix), jadi placeholder
  // harus "0" — "Rp0" tampil dobel sebagai "Rp Rp0" saat field kosong.
  placeholder = '0',
}: {
  label?: string;
  value: number;
  onChange: (n: number) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value ? formatIDR(value).replace('Rp', '').trim() : '');
  useEffect(() => {
    setText(value ? formatIDR(value).replace('Rp', '').trim() : '');
  }, [value]);
  return (
    <label className="field">
      {label ? <span className="field-label">{label}</span> : null}
      <span className="money-wrap">
        <span className="money-prefix">Rp</span>
        <input
          className="input money-input"
          inputMode="numeric"
          value={text}
          placeholder={placeholder}
          onChange={(e) => {
            const raw = e.target.value;
            setText(raw);
            onChange(parseRupiahSafe(raw));
          }}
        />
      </span>
    </label>
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger';
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

/** Angka beranimasi — diam bila prefers-reduced-motion aktif. */
export function AnimatedNumber({ value, prefix = '' }: { value: number; prefix?: string }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);
  useEffect(() => {
    const from = prevRef.current;
    prevRef.current = value;
    if (from === value) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(value);
      return;
    }
    const start = performance.now();
    const dur = 500;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / dur);
      setDisplay(Math.round(from + (value - from) * p));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <span>
      {prefix}
      {formatIDR(display)}
    </span>
  );
}
