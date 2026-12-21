import type { ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { usePos } from "../store/pos";
import {
  IconBook,
  IconClock,
  IconCup,
  IconHome,
  IconLogout,
  IconReceipt,
  IconTable,
} from "./icons";

const baseNavItems = [
  { to: "/", label: "Beranda", icon: IconHome },
  { to: "/order", label: "Pesanan", icon: IconCup },
  { to: "/table", label: "Meja", icon: IconTable },
  { to: "/shift", label: "Shift", icon: IconClock },
  { to: "/receipt", label: "Struk", icon: IconReceipt },
];

const sopNavItem = { to: "/sop", label: "SOP", icon: IconBook };

const roleLabels: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  cashier: "Kasir",
};

export function TopBar({ page }: { page: string }) {
  const { user, logout } = usePos();
  const navigate = useNavigate();

  function handleLogout() {
    void logout();
    navigate("/login", { replace: true });
  }

  return (
    <header className="topbar">
      <div className="topbar__left">
        <Link to="/" className="brand" aria-label="Kopi Senja, ke beranda">
          <span className="brand__mark" aria-hidden="true">
            KS
          </span>
          <span className="brand__name">Kopi Senja</span>
        </Link>
        <span className="topbar__sep" aria-hidden="true">
          /
        </span>
        <span className="topbar__page">{page}</span>
      </div>

      <div className="topbar__right">
        <span className="chip">{roleLabels[user?.role ?? ""] ?? "Kasir"}</span>
        <span className="topbar__cashier">{user?.name ?? "Kasir"}</span>
        <button type="button" className="icon-btn" onClick={handleLogout} aria-label="Keluar ke halaman masuk">
          <IconLogout />
        </button>
      </div>
    </header>
  );
}

export function BottomNav() {
  const { user } = usePos();
  const canUseSop = user?.role === "owner" || user?.role === "admin";
  const navItems = canUseSop
    ? [...baseNavItems.slice(0, 4), sopNavItem, baseNavItems[4]]
    : baseNavItems;
  return (
    <nav className="dock" aria-label="Navigasi utama">
      {navItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/"}
            className={({ isActive }) => `dock__item ${isActive ? "is-active" : ""}`.trim()}
          >
            <Icon />
            <span className="sr-only">{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

export function Shell({ page, children }: { page: string; children: ReactNode }) {
  return (
    <div className="shell">
      <TopBar page={page} />
      <main className="main">{children}</main>
      <BottomNav />
    </div>
  );
}
