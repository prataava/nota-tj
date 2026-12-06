'use client';
/**
 * components/Nav.tsx — sidebar desktop + bottom nav mobile, role-aware.
 *
 * - BOS (monitoring-only, rombak 6 Des 2026): HANYA halaman pemantauan —
 *   Dashboard, Semua Nota, Kas Toko, Penyerahan ke Bos, Laporan,
 *   Aktivitas, Pengaturan. TIDAK ADA menu operasional (Scan / Penjualan /
 *   Dana Kembalian / Ambil Uang / Pengeluaran) untuk bos.
 * - STAFF: HANYA halaman operasional + nota sendiri — Dashboard, Scan
 *   Nota, Semua Nota, Penjualan, Dana Kembalian, Ambil Uang, Pengeluaran,
 *   Aktivitas, Pengaturan. TIDAK ADA Kas Toko / Penyerahan ke Bos / Laporan.
 * - TIDAK ADA tombol bos yang terlihat di dashboard staff.
 * - Bos masuk lewat shortcut tersembunyi: ketuk logo 3x -> PIN pad.
 *   Hook-nya: prop onLogoTripleTap (diimplementasikan agen builder auth).
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef } from 'react';
import {
  Activity,
  Banknote,
  BarChart3,
  Coins,
  FileText,
  HandCoins,
  LayoutDashboard,
  Receipt,
  ScanLine,
  Settings,
  ShoppingCart,
  Store,
  Wallet,
} from 'lucide-react';
import { isTripleTap, recordTap } from '@/lib/tripleTap';
import type { Role } from '@/lib/types';

export interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: Role[];
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard, roles: ['BOS', 'STAFF'] },
  { href: '/scan', label: 'Scan Nota', icon: ScanLine, roles: ['STAFF'] },
  { href: '/nota', label: 'Semua Nota', icon: Receipt, roles: ['BOS', 'STAFF'] },
  { href: '/penjualan', label: 'Penjualan', icon: ShoppingCart, roles: ['STAFF'] },
  { href: '/kas', label: 'Kas Toko', icon: Wallet, roles: ['BOS'] },
  { href: '/kembalian', label: 'Dana Kembalian', icon: Coins, roles: ['STAFF'] },
  { href: '/ambil', label: 'Ambil Uang', icon: Banknote, roles: ['STAFF'] },
  { href: '/bos', label: 'Penyerahan ke Bos', icon: HandCoins, roles: ['BOS'] },
  { href: '/pengeluaran', label: 'Pengeluaran', icon: FileText, roles: ['STAFF'] },
  { href: '/laporan', label: 'Laporan', icon: BarChart3, roles: ['BOS'] },
  { href: '/aktivitas', label: 'Aktivitas', icon: Activity, roles: ['BOS', 'STAFF'] },
  { href: '/pengaturan', label: 'Pengaturan', icon: Settings, roles: ['BOS', 'STAFF'] },
];

const BOTTOM_NAV_HREFS = ['/', '/scan', '/nota', '/kas', '/pengaturan'];

export function Nav({
  role,
  onLogoTripleTap,
}: {
  role: Role;
  onLogoTripleTap?: () => void;
}) {
  const pathname = usePathname();
  const tapsRef = useRef<number[]>([]);
  const items = NAV_ITEMS.filter((i) => i.roles.includes(role));
  const bottomItems = items.filter((i) => BOTTOM_NAV_HREFS.includes(i.href));

  const handleLogoClick = () => {
    // Jendela 2500 ms (lib/tripleTap): ketukan tempo normal tetap terhitung.
    tapsRef.current = recordTap(tapsRef.current, Date.now());
    if (isTripleTap(tapsRef.current)) {
      tapsRef.current = [];
      onLogoTripleTap?.();
    }
  };

  return (
    <>
      <aside className="sidebar" aria-label="Navigasi utama">
        <button className="logo" onClick={handleLogoClick} aria-label="Nota TJ — ketuk 3x untuk Mode Bos">
          <span className="logo-icon">
            <Store size={22} />
          </span>
          <span className="logo-text">
            Nota TJ
            <small>store cash app</small>
          </span>
        </button>
        <nav className="side-nav">
          {items.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || (item.href !== '/' && pathname.startsWith(item.href));
            return (
              <Link key={item.href} href={item.href} className={`side-link ${active ? 'active' : ''}`}>
                <Icon size={19} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="side-foot">
          <span className={`role-badge role-${role.toLowerCase()}`}>{role === 'BOS' ? 'Mode Bos' : 'Staff'}</span>
        </div>
      </aside>

      <nav className="bottom-nav" aria-label="Navigasi bawah">
        {bottomItems.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || (item.href !== '/' && pathname.startsWith(item.href));
          return (
            <Link key={item.href} href={item.href} className={`bottom-link ${active ? 'active' : ''}`}>
              <Icon size={20} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
