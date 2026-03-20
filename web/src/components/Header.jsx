import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Logo } from './ui';

export function Header({ links }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  return (
    <header className="border-b border-line bg-white">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-9 gap-y-2 px-8 py-2.5">
        <NavLink to={user?.role === 'ADMIN' ? '/admin' : '/'} className="text-ink no-underline">
          <Logo />
        </NavLink>
        <nav aria-label="Main" className="flex flex-1 flex-wrap gap-6">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) =>
                `inline-flex min-h-11 items-center font-semibold no-underline ${isActive ? 'text-ink shadow-[inset_0_-3px_0_#0D6F56]' : 'text-muted hover:text-ink'}`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
        {user && <span className="text-[15px]">{user.name}</span>}
        <button
          className="min-h-11 font-semibold text-brand-ink underline-offset-4 hover:underline"
          onClick={async () => {
            await logout();
            nav('/login');
          }}
        >
          Sign out
        </button>
      </div>
    </header>
  );
}

export const participantLinks = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/account', label: 'Account' },
];
export const adminLinks = [
  { to: '/admin', label: 'Overview', end: true },
  { to: '/admin/exams', label: 'Exams' },
  { to: '/admin/bank', label: 'Question bank' },
  { to: '/admin/people', label: 'People' },
  { to: '/admin/log', label: 'Activity log' },
];
