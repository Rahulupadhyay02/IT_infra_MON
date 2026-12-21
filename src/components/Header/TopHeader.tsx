import { useAuth } from '../../hooks/useAuth';
import { useState } from 'react';
import { ChevronDown, User, LogOut } from 'lucide-react';
import { Link } from 'react-router-dom';
import { auth } from '../../config/firebase';

const TopHeader = () => {
  const { user, role } = useAuth();
  const [showDropdown, setShowDropdown] = useState(false);

  const getInitials = (email: string) => {
    return email
      .split('@')[0]
      .split('.')
      .map(part => part.charAt(0).toUpperCase())
      .join('');
  };

  return (
    <div className="bg-slate-800 text-white px-5 py-2 flex justify-between items-center text-sm">
      <span className="capitalize">Access role · {role}</span>
      <div className="flex items-center gap-4">
        {user && (
          <div className="relative">
            <button
              onClick={() => setShowDropdown(!showDropdown)}
              className="flex items-center gap-2 focus:outline-none"
            >
              <div className="w-7 h-7 bg-blue-500 rounded-full flex items-center justify-center font-bold text-xs">
                {getInitials(user.email || 'User')}
              </div>
              <span>{user.email}</span>
              <ChevronDown className="w-4 h-4" />
            </button>

            {showDropdown && (
              <div className="absolute right-0 mt-2 w-48 rounded-md shadow-lg bg-white ring-1 ring-black ring-opacity-5 z-[200]">
                <div className="py-1" role="menu" aria-orientation="vertical">
                  <Link
                    to="/profile"
                    className="flex items-center px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
                    role="menuitem"
                    onClick={() => setShowDropdown(false)}
                  >
                    <User className="w-4 h-4 mr-2" />
                    Profile
                  </Link>
                  <button
                    onClick={async () => {
                      await auth.signOut();
                      setShowDropdown(false);
                    }}
                    className="flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
                    role="menuitem"
                  >
                    <LogOut className="w-4 h-4 mr-2" />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default TopHeader;
