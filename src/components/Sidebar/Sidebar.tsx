import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  LayoutDashboard, Heart, AlertTriangle, Server, BarChart3,
  Scale, Ticket, Package, Shield, Zap, Clock, 
  ChevronLeft, ChevronRight, FileText 
} from 'lucide-react';
import logo from '../../assets/images/logo.png';
import { canVisit } from '../../data/access';
import { useAuth } from '../../hooks/useAuth';

interface SidebarProps {
  onNavigate?: () => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
}

const Sidebar: React.FC<SidebarProps> = ({ collapsed, setCollapsed, onNavigate }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = location.pathname;
  const { role } = useAuth();

  const menuSections = [
    {
      title: 'Monitoring',
      items: [
        { id: '/dashboard', icon: LayoutDashboard, label: 'Overview' },
        { id: '/system-health', icon: Heart, label: 'System Health' },
        { id: '/alerts', icon: AlertTriangle, label: 'Alerts' },
      ]
    },
    {
      title: 'Infrastructure',
      items: [
        { id: '/security-diagnostics', icon: Server, label: 'Security & Diagnostics' },
        { id: '/cloudwatch', icon: BarChart3, label: 'CloudWatch Metrics' },
        { id: '/load-balancers', icon: Scale, label: 'Load Balancers' },
      ]
    },
    {
      title: 'Service management',
      items: [
        { id: '/tickets', icon: Ticket, label: 'My Tickets' },
        { id: '/it-tickets', icon: Ticket, label: 'Helpdesk' },
        { id: '/asset-inventory', icon: Package, label: 'Asset Inventory' },
        { id: '/patch-management', icon: Shield, label: 'Patch Management' },
      ]
    },
    {
      title: 'Automation',
      items: [
        { id: '/automation-tasks', icon: Zap, label: 'Automation Tasks' },
        { id: '/scheduled-jobs', icon: Clock, label: 'Scheduled Jobs' },
      ]
    },
    {
      title: 'Reports',
      items: [
        { id: '/report', icon: FileText, label: 'Reports' },
      ]
    }
  ].map(section => ({
    ...section, items: section.items.filter(item => canVisit(role, item.id)),
  })).filter(section => section.items.length > 0);

  return (
    <>
      <div className="monitor-brand" role="img" aria-label="RR Group">
        <div className="monitor-logo"><img src={logo} alt="" /></div>
        <span className="monitor-wordmark"><b>R</b><b>R</b> Group</span>
      </div>
      <nav aria-label="Main navigation">
        {menuSections.map(section => (
          <section key={section.title}>
            <h2>{section.title}</h2>
            {section.items.map(({ id, label, icon: Icon }) => (
              <button key={id} title={label} aria-label={label}
                aria-current={currentPath === id ? 'page' : undefined}
                onClick={() => { navigate(id); onNavigate?.(); }}>
                <Icon size={18} /><span>{label}</span>
              </button>
            ))}
          </section>
        ))}
      </nav>
      <button className="nav-collapse" onClick={() => setCollapsed(!collapsed)}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        {collapsed ? <ChevronRight size={18} /> : <><ChevronLeft size={18} /><span>Collapse sidebar</span></>}
      </button>
    </>
  );
};

export default Sidebar;
