import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import {
  BarChart3,
  Building2,
  ClipboardList,
  CreditCard,
  FolderTree,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  Package,
  ScrollText,
  Settings,
  Timer,
  Truck,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { AdminRole } from '@ro/shared-types';
import { Button, cn } from '@ro/shared-ui';
import { useAuth } from '../hooks/useAuth';

const NAV: { to: string; label: string; icon: typeof LayoutDashboard; role: AdminRole }[] = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, role: 'staff' },
  { to: '/orders', label: 'Orders', icon: ClipboardList, role: 'staff' },
  { to: '/menu', label: 'Menu Management', icon: UtensilsCrossed, role: 'staff' },
  { to: '/categories', label: 'Categories', icon: FolderTree, role: 'staff' },
  { to: '/inventory', label: 'Inventory', icon: Package, role: 'staff' },
  { to: '/sessions', label: 'Ordering Sessions', icon: Timer, role: 'staff' },
  { to: '/buildings', label: 'Buildings', icon: Building2, role: 'staff' },
  { to: '/deliveries', label: 'Deliveries', icon: Truck, role: 'staff' },
  { to: '/payments', label: 'Payments', icon: CreditCard, role: 'manager' },
  { to: '/reports', label: 'Reports', icon: BarChart3, role: 'manager' },
  { to: '/settings', label: 'Settings', icon: Settings, role: 'staff' },
  { to: '/audit-logs', label: 'Audit Logs', icon: ScrollText, role: 'manager' },
];

export function Layout() {
  const { session, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = (
    <nav className="flex flex-col gap-1 p-3">
      {NAV.filter((n) => can(n.role)).map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            cn(
              'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              isActive ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
            )
          }
        >
          <Icon className="size-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="hidden border-r bg-card lg:flex lg:flex-col">
        <div className="border-b px-5 py-4 font-semibold">Restaurant Admin</div>
        <div className="flex-1 overflow-y-auto">{nav}</div>
        <UserBox name={session?.displayName ?? ''} role={session?.role ?? ''} onLogout={logout} />
      </aside>
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-card shadow-xl">
            <div className="flex items-center justify-between border-b px-5 py-4 font-semibold">
              Restaurant Admin
              <button onClick={() => setOpen(false)} aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{nav}</div>
            <UserBox
              name={session?.displayName ?? ''}
              role={session?.role ?? ''}
              onLogout={logout}
            />
          </aside>
        </div>
      ) : null}
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
          <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Open menu">
            <MenuIcon className="size-5" />
          </Button>
          <span className="font-semibold">Restaurant Admin</span>
        </header>
        <main className="mx-auto max-w-7xl p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function UserBox({ name, role, onLogout }: { name: string; role: string; onLogout: () => void }) {
  return (
    <div className="border-t p-3">
      <div className="px-2 pb-2 text-sm">
        <div className="truncate font-medium">{name}</div>
        <div className="text-xs capitalize text-muted-foreground">{role}</div>
      </div>
      <Button variant="outline" className="w-full" onClick={onLogout}>
        <LogOut /> Sign out
      </Button>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
