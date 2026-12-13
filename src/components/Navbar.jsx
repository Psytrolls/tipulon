import React, { useState } from 'react';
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
  PlusCircle
} from 'lucide-react';

export default function Navbar({ currentView, setCurrentView }) {
  const { user, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  const handleNav = (id) => {
    setCurrentView(id);
    setMobileMenuOpen(false);
  };

  return (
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
          <nav className="hidden lg:flex items-center gap-1">
            {links.map((link) => {
              const Icon = link.icon;
              const active = currentView === link.id;
              return (
                <button
                  key={link.id}
                  onClick={() => handleNav(link.id)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                      : 'text-slate-300 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{link.label}</span>
                </button>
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
  );
}
