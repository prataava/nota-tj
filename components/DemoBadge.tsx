'use client';
/**
 * components/DemoBadge.tsx — lencana DEMO (agen builder B1).
 *
 * Tampil hanya bila data yang sedang dipakai adalah data demo (isDemo).
 * Mode demo/produksi ditentukan dari data, bukan dari switch di sini
 * (switch mode adalah ranah pengaturan).
 */
import { FlaskConical } from 'lucide-react';
import { Badge } from './ui';

export function DemoBadge({ isDemo }: { isDemo: boolean }) {
  if (!isDemo) return null;
  return (
    <span title="Data demo — bukan data produksi">
      <Badge tone="warning">
        <FlaskConical size={13} /> DEMO
      </Badge>
    </span>
  );
}
