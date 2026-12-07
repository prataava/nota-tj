'use client';
/**
 * components/PinPad.tsx — PIN pad Mode Bos (agen builder B1).
 *
 * Dibuka lewat shortcut tersembunyi (ketuk logo 3x di Nav — event
 * 'nota-tj:bos-pin-request' dari AppShell — atau ketuk 3x judul di dashboard).
 * - Tombol angka 0-9, PIN 4-6 digit, tombol Masuk aktif bila >= 4 digit.
 * - Verifikasi via verifyBossPin() di lib/auth.ts (hash SHA-256 bersalt;
 *   TIDAK ADA PIN default — instalasi baru wajib atur PIN lewat
 *   "Atur PIN Bos (Pertama Kali)" di Pengaturan, lihat lib/auth.ts).
 * - PIN salah -> pesan error + hitung percobaan; kunci 30 detik setelah
 *   5 gagal — dicatat di IndexedDB settings (key 'pinLockout', via
 *   lib/auth.ts), BUKAN localStorage, supaya hapus localStorage saja tidak
 *   mereset kunci. Setiap percobaan gagal dan setiap lockout dicatat
 *   ke audit log (lib/db logAudit, fire-and-forget).
 *   JUJUR: ini tetap bukan keamanan server-side — DevTools bisa menghapus
 *   IndexedDB. Hanya menaikkan palang, bukan benteng.
 * - PIN benar -> onSuccess() (pemanggil mengubah role jadi BOS).
 * - Dukung keyboard fisik: digit, Backspace, Enter. Escape menutup (Modal).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Delete, Fingerprint } from 'lucide-react';
import {
  MAX_PIN_FAILS,
  PIN_LOCK_MS,
  clearPinLockout,
  emptyPinLockout,
  expiredPinLockout,
  getCurrentUser,
  getPinLockout,
  recordPinFailure,
  verifyBossPin,
  type PinLockoutState,
} from '@/lib/auth';
import { logAudit } from '@/lib/db';
import { Btn, Modal } from './ui';

const PIN_MIN = 4;
const PIN_MAX = 6;

export function PinPad({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [lock, setLock] = useState<PinLockoutState>(emptyPinLockout());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const pinRef = useRef(pin);
  pinRef.current = pin;

  const locked = lock.lockedUntil > nowMs;
  const remainingSec = locked ? Math.ceil((lock.lockedUntil - nowMs) / 1000) : 0;

  // Reset tiap kali dibuka; kunci yang sudah kedaluwarsa direset.
  // State lockout dibaca dari IndexedDB (lib/auth) — hapus localStorage
  // saja tidak mereset kunci.
  useEffect(() => {
    if (!open) return;
    setPin('');
    setError('');
    setVerifying(false);
    let cancelled = false;
    void (async () => {
      try {
        const stored = await getPinLockout();
        const state = expiredPinLockout(stored, Date.now());
        if (state !== stored) await clearPinLockout();
        if (!cancelled) setLock(state);
      } catch {
        if (!cancelled) setLock(emptyPinLockout());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open ]);

  // Hitung mundur kunci.
  useEffect(() => {
    if (!locked) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [locked]);

  const addDigit = useCallback((d: string) => {
    setError('');
    setPin((prev) => (prev.length >= PIN_MAX ? prev : prev + d));
  }, []);

  const backspace = useCallback(() => {
    setError('');
    setPin((prev) => prev.slice(0, -1));
  }, []);

  const submit = useCallback(async () => {
    const current = pinRef.current;
    if (current.length < PIN_MIN || verifying || lock.lockedUntil > Date.now()) return;
    setVerifying(true);
    setError('');
    try {
      const ok = await verifyBossPin(current);
      if (ok) {
        await clearPinLockout().catch(() => undefined);
        setLock(emptyPinLockout());
        setPin('');
        onSuccess();
      } else {
        // Catat kegagalan ke IndexedDB (lib/auth recordPinFailure):
        // attempts naik, kunci 30 detik bila mencapai MAX_PIN_FAILS.
        const next = await recordPinFailure();
        setLock(next);
        // Audit: percobaan gagal + lockout. Fire-and-forget — kegagalan
        // audit tidak boleh memblokir UI / mengubah pesan ke pengguna.
        const actor = getCurrentUser().id;
        void logAudit('auth.pin.fail', 'settings', actor, {
          detail: `Percobaan PIN bos gagal ke-${next.attempts}`,
        }).catch(() => undefined);
        if (next.lockedUntil > 0) {
          void logAudit('auth.pin.lockout', 'settings', actor, {
            detail: `PIN bos terkunci ${PIN_LOCK_MS / 1000} detik setelah ${MAX_PIN_FAILS} percobaan gagal`,
          }).catch(() => undefined);
        }
        setError(
          next.lockedUntil > 0
            ? `PIN salah ${MAX_PIN_FAILS} kali. Terkunci ${PIN_LOCK_MS / 1000} detik.`
            : `PIN salah. Percobaan tersisa: ${MAX_PIN_FAILS - next.attempts}.`,
        );
        setPin('');
      }
    } catch {
      setError('Gagal memverifikasi PIN. Coba lagi.');
    } finally {
      setVerifying(false);
    }
  }, [verifying, lock.lockedUntil, onSuccess]);

  // Keyboard fisik: digit, Backspace, Enter.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) addDigit(e.key);
      else if (e.key === 'Backspace') backspace();
      else if (e.key === 'Enter') void submit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, addDigit, backspace, submit]);

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  const keyStyle: React.CSSProperties = {
    width: '100%',
    aspectRatio: '1',
    borderRadius: '50%',
    background: 'var(--panel-strong)',
    border: '1px solid var(--border)',
    color: 'var(--text)',
    fontSize: 26,
    fontWeight: 700,
    cursor: 'pointer',
  };

  return (
    <Modal open={open} onClose={onClose} title="Mode Bos">
      <div style={{ textAlign: 'center' }}>
        <Fingerprint size={40} color="var(--accent)" style={{ margin: '0 auto' }} />
        <p className="muted" style={{ marginTop: 8 }}>
          Masukkan PIN untuk melanjutkan
        </p>
      </div>

      <div
        style={{ display: 'flex', justifyContent: 'center', gap: 14, margin: '18px 0 6px' }}
        aria-label={`${pin.length} dari ${PIN_MAX} digit terisi`}
      >
        {Array.from({ length: PIN_MAX }).map((_, i) => (
          <span
            key={i}
            style={{
              width: 16,
              height: 16,
              borderRadius: '50%',
              border: '1.5px solid var(--accent)',
              background: i < pin.length ? 'var(--accent)' : 'transparent',
            }}
          />
        ))}
      </div>
      <p className="muted" style={{ textAlign: 'center', fontSize: 13 }}>
        {pin.length < PIN_MIN
          ? `Masukkan PIN ${PIN_MIN}–${PIN_MAX} digit`
          : `${pin.length} digit — tekan Masuk untuk verifikasi`}
      </p>

      {error ? (
        <p style={{ color: '#f87171', textAlign: 'center', fontWeight: 700, marginTop: 10 }}>{error}</p>
      ) : null}
      {locked ? (
        <p style={{ color: '#f87171', textAlign: 'center', fontWeight: 700, marginTop: 6 }}>
          Terkunci — coba lagi dalam {remainingSec} detik.
        </p>
      ) : null}

      <div
        style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 18 }}
      >
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            style={keyStyle}
            onClick={() => addDigit(k)}
            disabled={locked || verifying}
            aria-label={`Angka ${k}`}
          >
            {k}
          </button>
        ))}
        <span aria-hidden="true" />
        <button
          type="button"
          style={keyStyle}
          onClick={() => addDigit('0')}
          disabled={locked || verifying}
          aria-label="Angka 0"
        >
          0
        </button>
        <button
          type="button"
          style={{ ...keyStyle, display: 'grid', placeItems: 'center' }}
          onClick={backspace}
          disabled={locked || verifying || pin.length === 0}
          aria-label="Hapus digit terakhir"
        >
          <Delete size={24} />
        </button>
      </div>

      <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
        <Btn variant="ghost" onClick={onClose} style={{ flex: 1 }}>
          Batal
        </Btn>
        <Btn
          variant="primary"
          onClick={() => void submit()}
          disabled={pin.length < PIN_MIN || locked}
          loading={verifying}
          style={{ flex: 1 }}
        >
          <Check size={18} /> Masuk
        </Btn>
      </div>
      <p className="muted" style={{ textAlign: 'center', fontSize: 12, marginTop: 14 }}>
        Ketuk logo 3x untuk Mode Bos
      </p>
    </Modal>
  );
}
