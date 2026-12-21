import { useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../../hooks/useAuth';
import { canVisit } from '../../data/access';

const NavigationTabs = () => {
  const { role } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const tabs = [
    { id: 'overview', label: 'Overview', path: '/dashboard' },
    { id: 'monitoring', label: 'Monitoring', path: '/system-health' },
    { id: 'infrastructure', label: 'Security & Diagnostics', path: '/security-diagnostics' },
    { id: 'automation', label: 'Automation', path: '/automation-tasks' },
    { id: 'tickets', label: 'My Tickets', path: '/tickets' },
    { id: 'helpdesk', label: 'Helpdesk', path: '/it-tickets' }
  ].filter(tab => canVisit(role, tab.path));

  return (
    <div className="bg-white border-b border-gray-200">
      <nav className="flex space-x-8 px-6" aria-label="Tabs">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => navigate(tab.path)}
            className={`
              py-4 px-1 inline-flex items-center border-b-2 font-medium text-sm transition-all duration-200
              ${location.pathname === tab.path
                ? 'border-blue-600 bg-blue-300 text-white'
                : 'border-transparent text-gray-500 hover:bg-blue-600 hover:text-white'
              }
            `}
          >
            {tab.label}
          </button>
        ))}
      </nav>
    </div>
  );
};

export default NavigationTabs;
