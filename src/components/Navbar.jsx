import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { 
  Bus, 
  LayoutDashboard, 
  ClipboardCheck, 
  FileText, 
  Package, 
  Users, 
  History, 
  LogOut, 
  Menu, 
  X,
  AlertTriangle,
  MapPin,
  BookOpen,
  Wrench,
  PlusCircle,
  ChevronDown
} from 'lucide-react';

export default function Navbar({ currentView, setCurrentView }) {
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [openGroup, setOpenGroup] = useState(null);

  // Count of open (unhandled) proactive faults → surfaced as a badge so the
  // technician can see at a glance that there are faults waiting.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const refresh = () => {
      fetch(`/api/takalot?status=${encodeURIComponent('פתוחה')}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (!cancelled && d) setOpenCount((d.takalot || []).length); })
        .catch(() => {});
    };
    refresh();
    const id = setInterval(refresh, 60000); // keep the badge live without navigation
    return () => { cancelled = true; clearInterval(id); };
  }, [user, currentView]);

  if (!user) return null;

  const isAdmin = user.role === 'admin';

  const techLinks = [
    { id: 'new-treatment', label: 'טיפול חדש', icon: ClipboardCheck },
    { id: 'takalot', label: 'תקלות יזומות', icon: Wrench },
    { id: 'takalot-history', label: 'היסטוריית תקלות', icon: History },
    { id: 'depot-map', label: 'מפת חניונים 🗺️', icon: MapPin },
    { id: 'reports', label: 'היסטוריית טיפולים', icon: FileText },
  ];

  const adminLinks = [
    { id: 'dashboard', label: 'לוח בקרה', icon: LayoutDashboard },
    { id: 'fleet', label: 'צי אוטובוסים', icon: Bus },
    { id: 'takalot', label: 'תקלות יזומות', icon: Wrench },
    { id: 'open-takalot', label: 'פתיחת תקלות', icon: PlusCircle },
    { id: 'takalot-history', label: 'היסטוריית תקלות', icon: History },
    { id: 'depot-map', label: 'מפת חניונים 🗺️', icon: MapPin },
    { id: 'follow-up', label: 'תור המשך טיפול', icon: AlertTriangle },
    { id: 'reports', label: 'דוחות והיסטוריה', icon: FileText },
    { id: 'products', label: 'ניהול מוצרים', icon: Package },
    { id: 'users', label: 'ניהול משתמשים', icon: Users },
    { id: 'audit-logs', label: 'יומן פעולות', icon: History },
  ];

  const links = isAdmin ? adminLinks : techLinks;

  // Primary destinations surfaced in the always-visible mobile bottom bar,
  // so the technician doesn't have to dig through the burger menu.
  const bottomLinks = isAdmin
    ? [
        { id: 'dashboard', label: 'בקרה', icon: LayoutDashboard },
        { id: 'takalot', label: 'תקלות', icon: Wrench, badge: openCount },
        { id: 'open-takalot', label: 'פתיחה', icon: PlusCircle },
      ]
    : [
        { id: 'new-treatment', label: 'טיפול', icon: ClipboardCheck },
        { id: 'takalot', label: 'תקלות', icon: Wrench, badge: openCount },
        { id: 'takalot-history', label: 'היסטוריה', icon: History },
      ];

  // Desktop menu: admin links are grouped into dropdown categories so the top
  // bar stays compact instead of overflowing. Technician keeps a flat row.
  const desktopMenu = isAdmin
    ? [
        { type: 'link', id: 'dashboard', label: 'לוח בקרה', icon: LayoutDashboard },
        { type: 'link', id: 'fleet', label: 'צי אוטובוסים', icon: Bus },
        {
          type: 'group', id: 'g-takalot', label: 'תקלות', icon: Wrench,
          items: [
            { id: 'takalot', label: 'תקלות יזומות', icon: Wrench },
            { id: 'open-takalot', label: 'פתיחת תקלות', icon: PlusCircle },
            { id: 'takalot-history', label: 'היסטוריית תקלות', icon: History },
          ],
        },
        {
          type: 'group', id: 'g-tipul', label: 'טיפולים', icon: FileText,
          items: [
            { id: 'depot-map', label: 'מפת חניונים 🗺️', icon: MapPin },
            { id: 'follow-up', label: 'תור המשך טיפול', icon: AlertTriangle },
            { id: 'reports', label: 'דוחות והיסטוריה', icon: FileText },
          ],
        },
        {
          type: 'group', id: 'g-admin', label: 'ניהול', icon: Users,
          items: [
            { id: 'products', label: 'ניהול מוצרים', icon: Package },
            { id: 'users', label: 'ניהול משתמשים', icon: Users },
            { id: 'audit-logs', label: 'יומן פעולות', icon: History },
          ],
        },
      ]
    : techLinks.map((l) => ({ type: 'link', ...l }));

  const handleNav = (id) => {
    setCurrentView(id);
    setMobileMenuOpen(false);
    setOpenGroup(null);
  };

  const linkClass = (active) =>
    `flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold transition-colors ${
      active
        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-[0_0_12px_rgba(16,185,129,0.25)]'
        : 'text-slate-300 hover:text-white hover:bg-white/5'
    }`;

  return (
    <>
    <header
      className="bg-slate-900/85 backdrop-blur-xl border-b border-white/10 sticky top-0 z-40 shadow-lg shadow-black/20 transition-all"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          
          {/* Logo & Brand */}
          <div className="flex items-center gap-3 cursor-pointer" onClick={() => setCurrentView(isAdmin ? 'dashboard' : 'new-treatment')}>
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center text-white shadow-lg shadow-emerald-500/40">
              <Bus className="w-6 h-6" />
            </div>
            <div>
              <span className="font-extrabold text-xl text-white tracking-tight">טיפולון</span>
              <span className="hidden sm:inline-block mr-2 text-xs font-medium text-emerald-300 bg-emerald-500/15 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                טיפול מונע באוטובוסים
              </span>
            </div>
          </div>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-1 min-w-0">
            {desktopMenu.map((entry) => {
              const Icon = entry.icon;
              if (entry.type === 'link') {
                return (
                  <button key={entry.id} onClick={() => handleNav(entry.id)} className={linkClass(currentView === entry.id)}>
                    <Icon className="w-4 h-4" />
                    <span>{entry.label}</span>
                  </button>
                );
              }
              // group dropdown
              const groupActive = entry.items.some((i) => i.id === currentView);
              const isOpen = openGroup === entry.id;
              return (
                <div key={entry.id} className="relative">
                  <button
                    onClick={() => setOpenGroup(isOpen ? null : entry.id)}
                    className={linkClass(groupActive)}
                    aria-expanded={isOpen}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{entry.label}</span>
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {isOpen && (
                    <>
                      <button className="fixed inset-0 z-40 cursor-default" onClick={() => setOpenGroup(null)} aria-hidden="true" tabIndex={-1}></button>
                      <div className="absolute top-full right-0 mt-1.5 w-56 bg-slate-900/98 backdrop-blur-xl border border-white/10 rounded-xl shadow-2xl shadow-black/40 py-1.5 z-50">
                        {entry.items.map((i) => {
                          const ItemIcon = i.icon;
                          const active = currentView === i.id;
                          return (
                            <button
                              key={i.id}
                              onClick={() => handleNav(i.id)}
                              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-semibold text-right transition-colors ${
                                active ? 'text-emerald-300 bg-emerald-500/10' : 'text-slate-200 hover:bg-white/5'
                              }`}
                            >
                              <ItemIcon className="w-4 h-4 flex-shrink-0" />
                              <span>{i.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </nav>

          {/* User Info & Actions */}
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2.5 bg-white/5 border border-white/10 rounded-full py-1 px-3">
              <div className="flex flex-col text-right">
                <span className="text-xs font-black text-slate-100 leading-tight">{user.fullName}</span>
                <span className="text-[10px] font-semibold text-slate-400 leading-none">
                  {isAdmin ? 'מנהל מערכת' : 'טכנאי שטח'}
                </span>
              </div>
              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                isAdmin ? 'bg-purple-500/20 text-purple-300' : 'bg-emerald-500/20 text-emerald-300'
              }`}>
                {isAdmin ? 'מנהל' : 'טכנאי'}
              </span>
            </div>

            <a
              href="/guide.html"
              target="_blank"
              rel="noopener noreferrer"
              title="מדריך הפעלה והדרכה"
              className="min-w-[44px] min-h-[44px] p-2 rounded-xl text-slate-300 hover:text-emerald-300 hover:bg-white/5 transition-colors flex items-center justify-center gap-1 text-xs font-bold"
              aria-label="מדריך הפעלה והדרכה"
            >
              <BookOpen className="w-5 h-5 text-emerald-400" />
              <span className="hidden md:inline">הדרכה</span>
            </a>

            <button
              onClick={logout}
              title="התנתק מהמערכת"
              className="min-w-[44px] min-h-[44px] p-2 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors flex items-center justify-center"
              aria-label="התנתק מהמערכת"
            >
              <LogOut className="w-5 h-5" />
            </button>

            {/* Mobile menu toggle */}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden min-w-[44px] min-h-[44px] p-2 rounded-xl text-slate-200 hover:bg-white/10 flex items-center justify-center"
              aria-label={mobileMenuOpen ? 'סגור תפריט ניווט' : 'פתח תפריט ניווט'}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer Menu */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-white/10 bg-slate-900/95 backdrop-blur-xl px-4 pt-2 pb-4 space-y-1 shadow-lg">
          <div className="py-2 border-b border-white/10 mb-2">
            <p className="text-sm font-bold text-slate-100">{user.fullName}</p>
            <p className="text-xs text-slate-400">{user.phone} ({isAdmin ? 'מנהל' : 'טכנאי'})</p>
          </div>
          {links.map((link) => {
            const Icon = link.icon;
            const active = currentView === link.id;
            return (
              <button
                key={link.id}
                onClick={() => handleNav(link.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-base font-semibold text-right transition-colors ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'text-slate-200 hover:bg-white/5'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{link.label}</span>
              </button>
            );
          })}
          
          <a
            href="/guide.html"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-base font-bold text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 transition-colors text-right mt-2"
          >
            <BookOpen className="w-5 h-5 text-emerald-400" />
            <span>מדריך הפעלה והדרכה 📖</span>
          </a>
        </div>
      )}
    </header>

    {/* Mobile bottom navigation — always visible, one tap to the key screens */}
    <nav
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur-xl border-t border-white/10 shadow-[0_-4px_20px_rgba(0,0,0,0.3)]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="flex items-stretch justify-around">
        {bottomLinks.map((link) => {
          const Icon = link.icon;
          const active = currentView === link.id;
          return (
            <button
              key={link.id}
              onClick={() => handleNav(link.id)}
              className={`relative flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-h-[58px] transition-colors ${active ? 'text-emerald-300' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {active && <span className="absolute top-0 inset-x-7 h-0.5 bg-emerald-400 rounded-full"></span>}
              <div className="relative">
                <Icon className="w-5 h-5" />
                {link.badge > 0 && (
                  <span className="absolute -top-1.5 -left-2 min-w-[16px] h-4 px-1 bg-rose-500 text-white text-[9px] font-black rounded-full flex items-center justify-center shadow">
                    {link.badge > 99 ? '99+' : link.badge}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-bold">{link.label}</span>
            </button>
          );
        })}
        <button
          onClick={() => setMobileMenuOpen(true)}
          className="flex-1 flex flex-col items-center justify-center gap-0.5 py-2 min-h-[58px] text-slate-400 hover:text-slate-200 transition-colors"
          aria-label="עוד"
        >
          <Menu className="w-5 h-5" />
          <span className="text-[10px] font-bold">עוד</span>
        </button>
      </div>
    </nav>
    </>
  );
}
