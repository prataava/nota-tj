'use client';
/**
 * components/PinPad.tsx — PIN pad Mode Bos (pintu masuk Mode Bos).
 *
 * Dibuka lewat shortcut tersembunyi (ketuk logo 3x di Nav — event
 * 'nota-tj:bos-pin-request' dari AppShell — atau ketuk 3x judul di dashboard).
 *
 * Dua tampilan, tergantung apakah PIN bos sudah ada:
 * - "Buat PIN Bos" — bila belum ada PIN tersimpan. Bos baru buat PIN
 *   (4 sampai 6 angka) lalu ulangi sekali untuk memastikan tidak salah
 *   ketik. Setelah PIN tersimpan, langsung masuk Mode Bos. TIDAK ADA
 *   kunci percobaan di tampilan ini.
 * - "Mode Bos — Masukkan PIN" — bila PIN sudah ada. Masukkan PIN untuk
 *   masuk Mode Bos. PIN salah -> pesan error + hitung percobaan; kunci
 *   30 detik setelah 5 kali salah — dicatat di IndexedDB settings
 *   (key 'pinLockout', via lib/auth.ts), BUKAN localStorage, supaya hapus
 *   localStorage saja tidak mereset kunci. Setiap percobaan gagal dan
 *   setiap penguncian dicatat ke audit log (lib/db logAudit,
 *   fire-and-forget).
 *   JUJUR: ini tetap bukan keamanan server-side — DevTools bisa menghapus
 *   IndexedDB. Hanya menaikkan palang, bukan benteng.
 * - PIN benar (atau PIN baru berhasil dibuat) -> onSuccess() (pemanggil
 *   mengubah role jadi BOS).
 * - Dukung keyboard fisik: digit, Backspace, Enter. Escape menutup (Modal).
 * - TIDAK ADA PIN default: instalasi baru wajib buat PIN di sini dulu.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Delete, Fingerprint } from 'lucide-react';
import {
  MAX_PIN_FAILS,
  PIN_LOCK_MS,
  clearPinLockout,
  emptyPinLockout,
  expiredPinLockout,
  getBossPinHash,
  getCurrentUser,
  getPinLockout,
  recordPinFailure,
  setBossPin,
  verifyBossPin,
  type PinLockoutState,
} from '@/lib/auth';
import { logAudit } from '@/lib/db';
import { Btn, Modal } from './ui';

const PIN_MIN = 4;
const PIN_MAX = 6;

type PinMode = 'loading' | 'create' | 'verify';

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
  const [firstPin, setFirstPin] = useState('');
  const [createPhase, setCreatePhase] = useState<1 | 2>(1);
  const [mode, setMode] = useState<PinMode>('loading');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [lock, setLock] = useState<PinLockoutState>(emptyPinLockout());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const firstPinRef = useRef(firstPin);
  firstPinRef.current = firstPin;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const phaseRef = useRef(createPhase);
  phaseRef.current = createPhase;
  const lockRef = useRef(lock);
  lockRef.current = lock;

  const locked = mode === 'verify' && lock.lockedUntil > nowMs;
  const remainingSec = locked ? Math.ceil((lock.lockedUntil - nowMs) / 1000) : 0;

  // Reset tiap kali dibuka; tentukan tampilan dari ada/tidaknya PIN tersimpan.
  // Kunci yang sudah kedaluwarsa direset. State lockout dibaca dari
  // IndexedDB (lib/auth) — hapus localStorage saja tidak mereset kunci.
  useEffect(() => {
    if (!open) return;
    setPin('');
    setFirstPin('');
    setCreatePhase(1);
    setError('');
    setVerifying(false);
    setMode('loading');
    setLock(emptyPinLockout());
    let cancelled = false;
    void (async () => {
      try {
        const hash = await getBossPinHash();
        if (cancelled) return;
        if (hash === null) {
          // Belum ada PIN: tampilkan "Buat PIN Bos".
          setMode('create');
          return;
        }
        setMode('verify');
        const stored = await getPinLockout();
        const state = expiredPinLockout(stored, Date.now());
        if (state !== stored) await clearPinLockout();
        if (!cancelled) setLock(state);
      } catch {
        // Bila pengecekan gagal, amannya tampilkan mode masukkan PIN:
        // tidak ada jalan masuk bos tanpa PIN.
        if (!cancelled) setMode('verify');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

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

  /** Ulangi dari awal saat buat PIN (tahap 2) — bila PIN pertama salah ketik. */
  const restartCreate = useCallback(() => {
    setFirstPin('');
    setPin('');
    setCreatePhase(1);
    setError('');
  }, []);

  const submit = useCallback(async () => {
    const current = pinRef.current;
    const currentMode = modeRef.current;
    if (currentMode === 'loading' || verifying) return;
    if (current.length < PIN_MIN) return;

    // --- Buat PIN Bos (belum ada PIN tersimpan) ---
    if (currentMode === 'create') {
      if (!/^\d{4,6}$/.test(current)) {
        setError('PIN harus 4 sampai 6 angka.');
        return;
      }
      // Tahap 1: simpan PIN baru, lanjut ke konfirmasi.
      if (phaseRef.current === 1) {
        setFirstPin(current);
        setPin('');
        setCreatePhase(2);
        setError('');
        return;
      }
      // Tahap 2: PIN yang diulang harus sama dengan PIN tahap 1.
      if (current !== firstPinRef.current) {
        setError('PIN yang diulang tidak sama, isi lagi dari awal.');
        setFirstPin('');
        setPin('');
        setCreatePhase(1);
        return;
      }
      setVerifying(true);
      setError('');
      try {
        // Cek ulang tepat sebelum simpan: bila PIN sudah dibuat di tab
        // lain, JANGAN timpa — pindah ke tampilan masukkan PIN.
        const existing = await getBossPinHash();
        if (existing !== null) {
          setMode('verify');
          setFirstPin('');
          setPin('');
          setCreatePhase(1);
          setError('PIN bos sudah dibuat — masukkan PIN bos.');
          try {
            const stored = await getPinLockout();
            setLock(expiredPinLockout(stored, Date.now()));
          } catch {
            // Abaikan: kunci dibaca ulang saat PinPad dibuka lagi.
          }
          return;
        }
        await setBossPin(current);
        await clearPinLockout().catch(() => undefined);
        setLock(emptyPinLockout());
        const actor = getCurrentUser().id;
        void logAudit('settings.pin.set-first', 'settings', actor, {
          detail: 'PIN bos pertama kali diatur',
        }).catch(() => undefined);
        setPin('');
        setFirstPin('');
        onSuccess();
      } catch {
        setError('Tidak bisa menyimpan PIN. Coba lagi.');
      } finally {
        setVerifying(false);
      }
      return;
    }

    // --- Masukkan PIN (verifikasi, PIN sudah ada) ---
    if (lockRef.current.lockedUntil > Date.now()) return;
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
            ? `PIN salah ${MAX_PIN_FAILS} kali. Tunggu ${PIN_LOCK_MS / 1000} detik sebelum coba lagi.`
            : `PIN salah, coba lagi. Sisa percobaan: ${MAX_PIN_FAILS - next.attempts} kali.`,
        );
        setPin('');
      }
    } catch {
      setError('Tidak bisa memeriksa PIN. Coba lagi.');
    } finally {
      setVerifying(false);
    }
  }, [verifying, onSuccess]);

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

  const title =
    mode === 'create' ? 'Buat PIN Bos' : mode === 'verify' ? 'Mode Bos — Masukkan PIN' : 'Mode Bos';
  const subtitle =
    mode === 'loading'
      ? 'Sebentar, memeriksa PIN…'
      : mode === 'create' && createPhase === 1
        ? 'Belum ada PIN bos di perangkat ini. Buat PIN bos baru, 4 sampai 6 angka.'
        : mode === 'create'
          ? 'Ulangi PIN yang sama supaya tidak salah ketik.'
          : 'Masukkan PIN untuk melanjutkan';
  const helper =
    mode === 'loading'
      ? 'Sebentar…'
      : mode === 'create' && createPhase === 1
        ? 'Buat PIN baru — 4 sampai 6 angka'
        : mode === 'create'
          ? 'Ulangi PIN baru'
          : pin.length < PIN_MIN
            ? 'Masukkan PIN 4 sampai 6 angka'
            : `${pin.length} angka — tekan Masuk`;
  const submitLabel =
    mode === 'create' && createPhase === 1
      ? 'Lanjut'
      : mode === 'create'
        ? 'Buat PIN & Masuk'
        : 'Masuk';

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div style={{ textAlign: 'center' }}>
        <Fingerprint size={40} color="var(--accent)" style={{ margin: '0 auto' }} />
        <p className="muted" style={{ marginTop: 8 }}>
          {subtitle}
        </p>
      </div>

      <div
        style={{ display: 'flex', justifyContent: 'center', gap: 14, margin: '18px 0 6px' }}
        aria-label={`${pin.length} dari ${PIN_MAX} angka terisi`}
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
        {helper}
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
            disabled={locked || verifying || mode === 'loading'}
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
          disabled={locked || verifying || mode === 'loading'}
          aria-label="Angka 0"
        >
          0
        </button>
        <button
          type="button"
          style={{ ...keyStyle, display: 'grid', placeItems: 'center' }}
          onClick={backspace}
          disabled={locked || verifying || mode === 'loading' || pin.length === 0}
          aria-label="Hapus angka terakhir"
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
          disabled={pin.length < PIN_MIN || locked || mode === 'loading'}
          loading={verifying}
          style={{ flex: 1 }}
        >
          <Check size={18} /> {submitLabel}
        </Btn>
      </div>
      {mode === 'create' && createPhase === 2 ? (
        <p style={{ textAlign: 'center', marginTop: 12 }}>
          <button
            type="button"
            onClick={restartCreate}
            disabled={verifying}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--accent)',
              fontSize: 13,
              cursor: 'pointer',
              textDecoration: 'underline',
            }}
          >
            Salah ketik PIN pertama? Ulangi dari awal
          </button>
        </p>
      ) : null}
      <p className="muted" style={{ textAlign: 'center', fontSize: 12, marginTop: 14 }}>
        {mode === 'create'
          ? 'PIN ini dipakai bos untuk masuk Mode Bos.'
          : 'Ketuk logo 3 kali untuk Mode Bos'}
      </p>
    </Modal>
  );
}
