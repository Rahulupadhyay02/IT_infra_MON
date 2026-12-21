import { Link } from 'react-router-dom';
import { useState } from 'react';
import { ChevronDown, LogOut, Menu, Server, Settings, User } from 'lucide-react';
import { auth } from '../../config/firebase';
import { canMonitor } from '../../data/access';
import { useAuth } from '../../hooks/useAuth';
import { useFleet } from '../../hooks/useFleet';
import { statusOf } from '../../monitoring/fleet';
import SearchBar from '../Search/SearchBar';

export default function MonitorHeader({ open, monitoring }: { open: () => void; monitoring: boolean }) {
  const { user, role } = useAuth();
  const [menu, setMenu] = useState(false);
  const { hosts, host, select, error } = useFleet();
  const name = user?.displayName || user?.email || 'Account';
  return (
    <header className="monitor-header">
      <button className="mobile-nav" aria-label="Open navigation" onClick={open}><Menu size={22} /></button>
      {canMonitor(role) && <div className="page-search"><SearchBar /></div>}
      <div className="account-actions">
        {monitoring && host && <label className="server-picker">
          <Server size={16} />
          <select aria-label="Selected server" value={host.id} onChange={e => select(e.target.value)}>
            {hosts.map(h => <option key={h.id} value={h.id}>{h.id} · {statusOf(h, !!error)}</option>)}
          </select>
        </label>}
        {canMonitor(role) && <Link className="settings-link" aria-label="Settings" to="/settings"><Settings size={19} /></Link>}
        <div className="account" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false); }}
          onKeyDown={e => { if (e.key === 'Escape') setMenu(false); }}>
          <button aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <b>{name.slice(0, 1).toUpperCase()}</b>
            <span>{name}<small>{role}</small></span><ChevronDown size={15} />
          </button>
          {menu && <div className="account-menu">
            <Link to="/profile" onClick={() => setMenu(false)}><User size={16} />Profile</Link>
            <button onClick={() => void auth.signOut()}><LogOut size={16} />Sign out</button>
          </div>}
        </div>
      </div>
    </header>
  );
}
