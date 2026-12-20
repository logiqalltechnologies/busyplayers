import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Menu, User, X } from 'lucide-react';
import { BusyPlayersLogo } from './BrandAssets';
import { useAuth } from '../context/AuthContext';

const DISCOVER_LINKS = [
  { label: 'Players', to: '/app/athletes' },
  { label: 'Academies', to: '/app/teams' },
  { label: 'Coaches', to: '/app/coaches' },
];

export const Navbar: React.FC = () => {
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const handleLogout = async () => {
    await logout();
    setMobileOpen(false);
    navigate('/');
  };

  useEffect(() => {
    setDiscoverOpen(false);
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setDiscoverOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDiscoverOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  return (
    <>
      <header className="fixed top-0 left-0 right-0 z-40 w-full bg-white/95 backdrop-blur-sm border-b border-[#E5E0D8] h-20">
        <nav
          ref={navRef}
          aria-label="Main"
          className="flex items-center w-full h-full relative md:max-w-[1440px] mx-auto"
        >
          {/* Left: Brand Logo */}
          <div className="flex flex-none items-center h-full">
            <span className="px-4 md:pl-8 md:pr-6">
              <Link to="/" className="inline-flex items-center focus:outline-none" aria-label="Busy Players Home">
                <BusyPlayersLogo variant="dark" className="h-[28px] sm:h-[36px] lg:h-[44px] w-auto" />
              </Link>
            </span>
          </div>

          {/* Center-Left: Discover Dropdown */}
          <div className="hidden flex-1 my-0 lg:flex items-center lg:pl-2 xl:pl-3">
            <div className="relative">
              <button
                type="button"
                onClick={() => setDiscoverOpen((prev) => !prev)}
                aria-expanded={discoverOpen}
                className="py-4 px-5 flex items-center gap-2.5 text-[14px] font-medium text-[#1f2937] hover:text-[#0369A1] focus:outline-none transition-colors"
              >
                <span>Discover</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    discoverOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {discoverOpen && (
                <div
                  role="dialog"
                  aria-label="Discover menu"
                  className="absolute left-0 top-full w-[210px] rounded-lg bg-white shadow-md border border-gray-100 py-2.5 z-50"
                >
                  {DISCOVER_LINKS.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="block w-[210px] py-2.5 px-5 text-[14px] font-medium text-[#1f2937] hover:bg-gray-50 hover:text-[#0369A1] transition-colors"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <Link
              to="/platform"
              className="py-4 px-4 text-[14px] font-medium text-[#1f2937] hover:text-[#0369A1] transition-colors"
            >
              Platform
            </Link>
          </div>

          {/* Right: Auth CTAs or Logged-in User + Mobile Menu Button */}
          <div className="flex flex-auto items-center justify-end gap-2 pr-3 sm:gap-4 sm:pr-4 lg:pr-6 lg:flex-none">
            {user ? (
              <>
                <div className="hidden sm:flex items-center gap-2 text-[13.5px] font-medium text-[#1f2937] bg-[#F4F5F7] border border-gray-200 rounded-full px-3 py-1.5">
                  <User className="w-3.5 h-3.5 text-[#0369A1]" />
                  <span className="max-w-[140px] truncate">{user.fullName}</span>
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0369A1] bg-[#E0F2FE] px-2 py-0.5 rounded-full">
                    {user.role === 'athlete' ? 'Player' : user.role === 'academy' ? 'Academy' : 'Coach'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#1f2937] border border-[#1f2937] rounded py-2 px-3.5 sm:px-4 hover:bg-gray-50 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Log out</span>
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/join"
                  className="hidden sm:inline-block py-2 px-4 rounded-md text-[14px] font-medium text-[#111827] hover:text-[#0284C7] transition-colors"
                >
                  Sign up
                </Link>
                <Link
                  to="/signin"
                  className="py-2 px-3.5 sm:px-4 rounded-md border border-[#111827] text-[14px] font-medium text-[#111827] hover:border-[#0284C7] hover:text-[#0284C7] hover:scale-[1.02] active:scale-[0.97] transition-all duration-150"
                >
                  Log in
                </Link>
              </>
            )}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 text-[#1f2937] hover:bg-gray-100 rounded"
            >
              <Menu className="w-6 h-6" />
            </button>
          </div>
        </nav>
      </header>

      {/* Spacer for fixed 80px header */}
      <div className="h-20" />

      {/* Mobile Full-Screen Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 bg-white lg:hidden overflow-y-auto">
          <div className="flex items-center justify-between h-20 px-6 border-b border-gray-100">
            <Link to="/" onClick={() => setMobileOpen(false)} aria-label="Busy Players Home">
              <BusyPlayersLogo variant="dark" />
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="p-2 text-[#111827] hover:bg-gray-100 rounded"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          <div className="px-6 py-6 flex flex-col gap-6">
            {user ? (
              <div className="rounded-xl border border-gray-200 bg-[#F4F5F7] p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[15px] font-bold text-[#111827] truncate">{user.fullName}</div>
                  <div className="text-[12.5px] text-gray-500 truncate">
                    {user.email} &bull; {user.role === 'athlete' ? 'Player' : user.role === 'academy' ? 'Academy' : 'Coach'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-3.5 py-2 rounded border border-[#1F2937] bg-white text-[13px] font-semibold text-[#111827] shrink-0"
                >
                  Log out
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Link
                  to="/join"
                  className="py-3 text-center rounded bg-[#0369A1] text-white font-semibold text-[15px]"
                >
                  Sign Up
                </Link>
                <Link
                  to="/signin"
                  className="py-3 text-center rounded border border-[#1F2937] text-[#111827] font-semibold text-[15px]"
                >
                  Log In
                </Link>
              </div>
            )}

            <div>
              <h3 className="text-[13px] font-bold uppercase tracking-wider text-gray-500 mb-2">
                Discover
              </h3>
              <div className="flex flex-col divide-y divide-gray-100">
                {DISCOVER_LINKS.map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    className="py-3 text-[16px] font-medium text-[#111827]"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-[13px] font-bold uppercase tracking-wider text-gray-500 mb-2">
                About
              </h3>
              <div className="flex flex-col divide-y divide-gray-100">
                <Link to="/app/account/plans/athletes" className="py-3 text-[16px] font-medium text-[#111827]">
                  Pricing
                </Link>
                <Link to="/resources/recruiting-guide/" className="py-3 text-[16px] font-medium text-[#111827]">
                  Recruiting guide
                </Link>
                <Link to="/app/company" className="py-3 text-[16px] font-medium text-[#111827]">
                  Company
                </Link>
                <Link to="/support" className="py-3 text-[16px] font-medium text-[#111827]">
                  Contact &amp; Help
                </Link>
                <Link to="/policies/terms" className="py-3 text-[16px] font-medium text-[#111827]">
                  Legal
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
