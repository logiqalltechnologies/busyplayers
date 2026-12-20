import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  Award,
  Brain,
  Calendar,
  CheckCircle2,
  Coins,
  Globe,
  Lock,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { Navbar } from '../components/Navbar';
import { Footer } from '../components/Footer';
import { useAuth } from '../context/AuthContext';

type ModuleTab =
  | 'connect'
  | 'academy'
  | 'training'
  | 'events'
  | 'collect'
  | 'fantasy'
  | 'trust'
  | 'admin';

interface SportItem {
  slug: string;
  name: string;
  category: string;
  ai_supported: boolean;
  fantasy_supported: boolean;
  positions: string[];
}

interface FlagItem {
  key: string;
  enabled: boolean;
  description: string;
}

const TABS: Array<{ id: ModuleTab; label: string; to: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'connect', label: 'Busy Connect', to: '/connect', icon: Users },
  { id: 'academy', label: 'Busy Academy', to: '/academy', icon: Award },
  { id: 'training', label: 'Training & AI', to: '/training', icon: Brain },
  { id: 'events', label: 'Busy Events', to: '/events', icon: Calendar },
  { id: 'collect', label: 'Busy Collect', to: '/collect', icon: Sparkles },
  { id: 'fantasy', label: 'Busy Fantasy', to: '/fantasy', icon: Trophy },
  { id: 'trust', label: 'Trust & Safety', to: '/trust', icon: ShieldCheck },
  { id: 'admin', label: 'Admin', to: '/admin', icon: Lock },
];

export const PlatformHubPage: React.FC<{ defaultTab?: ModuleTab }> = ({ defaultTab = 'connect' }) => {
  const location = useLocation();
  const { user, token } = useAuth();

  const pathTab = TABS.find((t) => location.pathname.startsWith(t.to))?.id ?? defaultTab;
  const [activeTab, setActiveTab] = useState<ModuleTab>(pathTab);

  const [sports, setSports] = useState<SportItem[]>([]);
  const [flags, setFlags] = useState<FlagItem[]>([]);
  const [selectedSport, setSelectedSport] = useState('football-soccer');
  const [statusMsg, setStatusMsg] = useState('');

  // Connect state
  const [searchTarget, setSearchTarget] = useState<'athletes' | 'coaches' | 'academies' | 'communities' | 'events'>('athletes');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<Record<string, unknown>>>([]);
  const [communities, setCommunities] = useState<Array<{ id: number; name: string; sport_slug: string; location_label: string }>>([]);
  const [newCommunityName, setNewCommunityName] = useState('');

  // Academy state
  const [offerings, setOfferings] = useState<Array<Record<string, unknown>>>([]);

  // Training & AI state
  const [logs, setLogs] = useState<Array<{ id: number; activity_type: string; duration_minutes: number; intensity: string; sport_slug: string }>>([]);
  const [logActivity, setLogActivity] = useState('Technical Footwork & Conditioning');
  const [logDuration, setLogDuration] = useState(45);
  const [aiReports, setAiReports] = useState<Array<Record<string, unknown>>>([]);

  // Events state
  const [events, setEvents] = useState<Array<{ id: number; title: string; event_type: string; sport_slug: string; venue_label: string; starts_at: string }>>([]);

  // Collect & Fantasy state
  const [collectibles, setCollectibles] = useState<Array<Record<string, unknown>>>([]);
  const [leagues, setLeagues] = useState<Array<Record<string, unknown>>>([]);

  // Trust state
  const [dob, setDob] = useState('');
  const [jurisdiction, setJurisdiction] = useState('GLOBAL');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [trustOverview, setTrustOverview] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    setActiveTab(pathTab);
  }, [pathTab]);

  const authHeaders: HeadersInit = token
    ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    : { 'Content-Type': 'application/json' };

  const isFlagEnabled = (key: string) => flags.find((f) => f.key === key)?.enabled ?? false;

  useEffect(() => {
    fetch('/api/v1/sports')
      .then((r) => r.json())
      .then((d) => setSports(d.sports || []))
      .catch(() => {});

    fetch('/api/v1/admin/flags')
      .then((r) => r.json())
      .then((d) => setFlags(d.flags || []))
      .catch(() => {});

    fetch('/api/v1/connect/communities')
      .then((r) => r.json())
      .then((d) => setCommunities(d.communities || []))
      .catch(() => {});

    fetch('/api/v1/academy/offerings', { headers: authHeaders, credentials: 'include' })
      .then((r) => r.json())
      .then((d) => setOfferings(d.offerings || []))
      .catch(() => {});

    fetch('/api/v1/events')
      .then((r) => r.json())
      .then((d) => setEvents(d.events || []))
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!token) return;
    fetch('/api/v1/development/dashboard', { headers: authHeaders, credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setLogs(d.trainingLogs || []);
      })
      .catch(() => {});

    fetch('/api/v1/intelligence/reports', { headers: authHeaders, credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setAiReports(d.reports || []);
      })
      .catch(() => {});

    fetch('/api/v1/trust/overview', { headers: authHeaders, credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setTrustOverview(d);
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (isFlagEnabled('collectibles_enabled')) {
      fetch('/api/v1/collectibles')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setCollectibles(d.collectibles || []))
        .catch(() => {});
    }
    if (isFlagEnabled('fantasy_enabled')) {
      fetch('/api/v1/fantasy/leagues')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setLeagues(d.leagues || []))
        .catch(() => {});
    }
  }, [flags]);

  const handleContextualSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(
      `/api/v1/connect/search?type=${encodeURIComponent(searchTarget)}&q=${encodeURIComponent(searchQuery)}&sport=${encodeURIComponent(selectedSport)}`
    );
    const data = await res.json();
    setSearchResults(data.results || []);
  };

  const handleCreateCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    const res = await fetch('/api/v1/connect/communities', {
      method: 'POST',
      headers: authHeaders,
      credentials: 'include',
      body: JSON.stringify({ name: newCommunityName, sportSlug: selectedSport, locationLabel: 'Global' }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error || 'Sign in required to create communities.');
      return;
    }
    setCommunities((prev) => [data.community, ...prev]);
    setNewCommunityName('');
    setStatusMsg('Community created.');
  };

  const handleLogTraining = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    const res = await fetch('/api/v1/development/logs', {
      method: 'POST',
      headers: authHeaders,
      credentials: 'include',
      body: JSON.stringify({
        sportSlug: selectedSport,
        activityType: logActivity,
        durationMinutes: Number(logDuration),
        intensity: 'high',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error || 'Sign in required to log training.');
      return;
    }
    setLogs((prev) => [data.trainingLog, ...prev]);
    setStatusMsg('Training session logged.');
  };

  const handleRunAiAnalysis = async () => {
    setStatusMsg('');
    const res = await fetch('/api/v1/intelligence/analyze', {
      method: 'POST',
      headers: authHeaders,
      credentials: 'include',
      body: JSON.stringify({
        sportSlug: selectedSport,
        mediaLabel: `${selectedSport} practice clip`,
        faceVoiceBiometricConsent: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error || 'Could not run AI analysis.');
      return;
    }
    setAiReports((prev) => [data.report, ...prev]);
    setStatusMsg('AI analysis generated with confidence score & medical disclaimer.');
  };

  const handleSaveAgeProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    const res = await fetch('/api/v1/trust/age-profile', {
      method: 'POST',
      headers: authHeaders,
      credentials: 'include',
      body: JSON.stringify({ dateOfBirth: dob, jurisdiction, guardianEmail }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(data.error || 'Could not update age profile.');
      return;
    }
    setStatusMsg(
      data.isMinor
        ? 'Minor safeguarding defaults applied: private/connections-only discovery & guardian approval required.'
        : 'Adult age profile verified.'
    );
  };

  const handleSwitchRole = async (roleName: string) => {
    const res = await fetch('/api/v1/connect/roles/switch', {
      method: 'POST',
      headers: authHeaders,
      credentials: 'include',
      body: JSON.stringify({ roleName }),
    });
    const data = await res.json();
    setStatusMsg(res.ok ? `Switched active role to ${data.activeRole}` : data.error);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#111827]">
      <Navbar />
      <main className="flex-1 pt-24 pb-16 px-4 sm:px-8 max-w-[1320px] w-full mx-auto">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#0369A1] bg-[#E0F2FE] px-3 py-1 rounded-full">
              <Globe className="w-3.5 h-3.5" /> BusyPlayers.com — Where Sports Connect
            </span>
            <h1 className="text-[28px] sm:text-[34px] font-bold tracking-tight mt-2">
              Modular Multi-Sport Platform
            </h1>
            <p className="text-[14.5px] text-[#4B5563] mt-1">
              25 configurable sports • Minor-safe defaults • Auditable consents • Explainable AI • Virtual-only Fantasy
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="global-sport-select" className="text-[12.5px] font-semibold text-gray-600">
              Sport Context ({sports.length || 25}):
            </label>
            <select
              id="global-sport-select"
              value={selectedSport}
              onChange={(e) => setSelectedSport(e.target.value)}
              className="bg-white border border-gray-300 rounded-lg px-3 py-2 text-[13.5px] font-medium"
            >
              {sports.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Module Navigation Pills */}
        <nav aria-label="Platform modules" className="flex flex-wrap gap-2 mb-6 border-b border-[#E5E0D8] pb-4">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <Link
                key={tab.id}
                to={tab.to}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-[13.5px] font-semibold transition-all ${
                  active
                    ? 'bg-[#0B0F17] text-white shadow-sm'
                    : 'bg-white border border-[#E5E0D8] text-[#374151] hover:border-gray-400'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>

        {statusMsg && (
          <div className="mb-5 rounded-xl bg-[#E0F2FE] border border-[#0284C7]/30 px-4 py-3 text-[13.5px] font-medium text-[#0369A1] flex items-center justify-between">
            <span>{statusMsg}</span>
            <button type="button" onClick={() => setStatusMsg('')} className="text-xs underline ml-4">
              Dismiss
            </button>
          </div>
        )}

        {/* TAB: BUSY CONNECT */}
        {activeTab === 'connect' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="lg:col-span-2 bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[20px] font-bold">Contextual Discovery & Multi-Role Connect</h2>
                {user && (
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-gray-500">Switch Role:</span>
                    {['athlete', 'coach', 'scout', 'academy', 'fan', 'collector'].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => handleSwitchRole(r)}
                        className="px-2.5 py-1 rounded-md text-[12px] font-semibold border border-gray-200 hover:bg-gray-50 capitalize"
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <form onSubmit={handleContextualSearch} className="flex flex-col sm:flex-row gap-2.5">
                <select
                  value={searchTarget}
                  onChange={(e) => setSearchTarget(e.target.value as typeof searchTarget)}
                  className="bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-[14px]"
                >
                  <option value="athletes">Athletes</option>
                  <option value="coaches">Coaches</option>
                  <option value="academies">Academies</option>
                  <option value="communities">Communities</option>
                  <option value="events">Events</option>
                </select>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name, city, or title..."
                  className="flex-1 bg-white border border-gray-300 rounded-lg px-3.5 py-2.5 text-[14px]"
                />
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-lg bg-[#0B0F17] text-white text-[14px] font-semibold hover:bg-[#1f2937]"
                >
                  Search
                </button>
              </form>

              <div className="space-y-2.5">
                {searchResults.length === 0 ? (
                  <p className="text-[13.5px] text-gray-500">
                    Run a contextual search above. Minor profiles and private accounts are automatically excluded from public discovery.
                  </p>
                ) : (
                  searchResults.map((item, idx) => (
                    <div key={idx} className="p-3.5 rounded-xl border border-gray-200 flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-[14.5px]">
                          {String(item.full_name || item.name || item.title || 'Result')}
                        </div>
                        <div className="text-[12.5px] text-gray-500">
                          {String(item.sport || item.sport_slug || '')} {item.city ? `• ${item.city}` : ''}
                        </div>
                      </div>
                      <span className="text-[11.5px] font-semibold px-2.5 py-1 rounded-full bg-gray-100 text-gray-700 capitalize">
                        {String(item.active_role || item.role || searchTarget)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-[#0369A1]" />
                <h2 className="text-[18px] font-bold">Sport Communities</h2>
              </div>
              <form onSubmit={handleCreateCommunity} className="flex gap-2">
                <input
                  type="text"
                  value={newCommunityName}
                  onChange={(e) => setNewCommunityName(e.target.value)}
                  placeholder="New community name..."
                  className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-[13.5px]"
                />
                <button type="submit" className="px-3.5 py-2 rounded-lg bg-[#0284C7] text-white text-[13px] font-semibold">
                  Create
                </button>
              </form>
              <div className="space-y-2.5">
                {communities.length === 0 ? (
                  <p className="text-[13px] text-gray-500">No communities yet — create the first one for {selectedSport}.</p>
                ) : (
                  communities.map((c) => (
                    <div key={c.id} className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0D8]">
                      <div className="font-semibold text-[14px]">{c.name}</div>
                      <div className="text-[12px] text-gray-500">{c.sport_slug} • {c.location_label || 'Global'}</div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}

        {/* TAB: BUSY ACADEMY */}
        {activeTab === 'academy' && (
          <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-5">
            <div>
              <h2 className="text-[20px] font-bold">Busy Academy — Coach Discovery & Transparent Bookings</h2>
              <p className="text-[13.5px] text-gray-600 mt-1">
                Every booking displays full subtotal, tax, platform fee, and cancellation policy before payment. Match scores are assistive recommendations only.
              </p>
            </div>
            {offerings.length === 0 ? (
              <p className="text-[14px] text-gray-500">No active coach offerings listed yet. Coaches can publish sessions via <code>POST /api/v1/academy/offerings</code>.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {offerings.map((o) => (
                  <div key={String(o.id)} className="p-4 rounded-xl border border-gray-200 space-y-2">
                    <div className="font-bold text-[16px]">{String(o.title)}</div>
                    <div className="text-[13px] text-gray-600">
                      Coach: {String(o.coach_name)} • {String(o.sport_slug)} • {String(o.delivery_mode)}
                    </div>
                    <div className="text-[12.5px] text-gray-500">{String(o.cancellation_policy)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB: TRAINING & AI INTELLIGENCE */}
        {activeTab === 'training' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Activity className="w-5 h-5 text-[#0369A1]" />
                <h2 className="text-[19px] font-bold">Phase 2: Training Log & Progress</h2>
              </div>
              <form onSubmit={handleLogTraining} className="space-y-3">
                <input
                  type="text"
                  value={logActivity}
                  onChange={(e) => setLogActivity(e.target.value)}
                  placeholder="Activity type"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-[14px]"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={5}
                    value={logDuration}
                    onChange={(e) => setLogDuration(Number(e.target.value))}
                    className="w-28 border border-gray-300 rounded-lg px-3 py-2 text-[14px]"
                  />
                  <button type="submit" className="px-4 py-2 rounded-lg bg-[#0B0F17] text-white text-[13.5px] font-semibold">
                    Log Session
                  </button>
                </div>
              </form>
              <div className="space-y-2">
                {logs.map((l) => (
                  <div key={l.id} className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0D8] flex justify-between text-[13.5px]">
                    <span className="font-medium">{l.activity_type}</span>
                    <span className="text-gray-600">{l.duration_minutes} min • {l.sport_slug}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Brain className="w-5 h-5 text-[#0369A1]" />
                  <h2 className="text-[19px] font-bold">Phase 3: Busy Intelligence (Staged AI)</h2>
                </div>
                <button
                  type="button"
                  onClick={handleRunAiAnalysis}
                  className="px-3.5 py-2 rounded-lg bg-[#0284C7] text-white text-[13px] font-semibold"
                >
                  Run Analysis
                </button>
              </div>
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[12.5px] text-amber-900">
                <strong>AI Governance:</strong> Staged rollout for 4 sports only (Football/Soccer, Cricket, Basketball, Tennis).
                Assistive only — never diagnoses injuries or medical conditions.
              </div>
              <div className="space-y-3">
                {aiReports.map((r) => (
                  <div key={String(r.id)} className="p-3.5 rounded-xl border border-gray-200 space-y-1.5 text-[13px]">
                    <div className="font-semibold">{String(r.media_label)} ({String(r.sport_slug)})</div>
                    <div className="text-[#0369A1] font-medium">Confidence: {String(r.confidence_score)} — {String(r.uncertainty_note)}</div>
                    <div className="text-gray-600">{String(r.medical_disclaimer)}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB: BUSY EVENTS */}
        {activeTab === 'events' && (
          <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
            <h2 className="text-[20px] font-bold">Busy Events — Tournaments, Trials, Camps & Showcases</h2>
            {events.length === 0 ? (
              <p className="text-[14px] text-gray-500">No upcoming events published yet. Organisers can publish via <code>POST /api/v1/events</code>.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {events.map((ev) => (
                  <div key={ev.id} className="p-4 rounded-xl border border-gray-200">
                    <div className="font-bold text-[15.5px]">{ev.title}</div>
                    <div className="text-[13px] text-gray-600 mt-1">
                      {ev.event_type} • {ev.sport_slug} • {ev.venue_label}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB: BUSY COLLECT */}
        {activeTab === 'collect' && (
          <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
            <h2 className="text-[20px] font-bold">Phase 4: Busy Collect (Non-Blockchain Catalogue)</h2>
            {!isFlagEnabled('collectibles_enabled') ? (
              <div className="rounded-xl bg-gray-100 border border-gray-200 p-4 text-[14px] text-gray-700">
                <strong>Feature Flagged Off:</strong> Collectibles are disabled behind <code>collectibles_enabled</code> until IP, likeness, and minor-guardian workflows are approved by Admin.
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[13px] text-gray-600">
                  Personal non-commercial digital access only. No investment return or guaranteed resale promised.
                </p>
                {collectibles.map((c) => (
                  <div key={String(c.id)} className="p-3.5 rounded-xl border border-gray-200">
                    <div className="font-bold">{String(c.title)}</div>
                    <div className="text-[13px] text-gray-600">{String(c.description)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB: BUSY FANTASY */}
        {activeTab === 'fantasy' && (
          <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Coins className="w-5 h-5 text-[#0369A1]" />
              <h2 className="text-[20px] font-bold">Phase 5: Busy Fantasy (Virtual Points Only)</h2>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-[13px] text-emerald-900">
              <strong>Virtual-Points-Only Guarantee:</strong> Zero cash stakes, zero paid entry fees, zero cash prizes. Virtual points are strictly non-transferable and non-redeemable.
            </div>
            {!isFlagEnabled('fantasy_enabled') ? (
              <div className="rounded-xl bg-gray-100 border border-gray-200 p-4 text-[14px] text-gray-700">
                <strong>Feature Flagged Off:</strong> Busy Fantasy is currently disabled behind <code>fantasy_enabled</code> until scoring partnerships & legal review are enabled.
              </div>
            ) : (
              <div className="space-y-3">
                {leagues.map((l) => (
                  <div key={String(l.id)} className="p-3.5 rounded-xl border border-gray-200">
                    <div className="font-bold">{String(l.name)}</div>
                    <div className="text-[13px] text-gray-600">Season: {String(l.season)} • Virtual Budget: {String(l.virtual_budget)} pts</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB: TRUST & SAFEGUARDING */}
        {activeTab === 'trust' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
              <h2 className="text-[19px] font-bold">Age-Aware & Minor Safeguarding Profile</h2>
              <form onSubmit={handleSaveAgeProfile} className="space-y-3">
                <div>
                  <label className="block text-[13px] font-semibold mb-1">Date of Birth</label>
                  <input type="date" value={dob} onChange={(e) => setDob(e.target.value)} required className="w-full border border-gray-300 rounded-lg px-3 py-2 text-[14px]" />
                </div>
                <div>
                  <label className="block text-[13px] font-semibold mb-1">Jurisdiction</label>
                  <select value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-[14px]">
                    <option value="GLOBAL">Global (Threshold 16)</option>
                    <option value="US">United States (Threshold 13)</option>
                    <option value="UK">United Kingdom (Threshold 13)</option>
                    <option value="EU">European Union (Threshold 16)</option>
                    <option value="IN">India (Threshold 18)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[13px] font-semibold mb-1">Parent / Guardian Email (if minor)</label>
                  <input type="email" value={guardianEmail} onChange={(e) => setGuardianEmail(e.target.value)} placeholder="parent@example.com" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-[14px]" />
                </div>
                <button type="submit" className="px-4 py-2.5 rounded-lg bg-[#0B0F17] text-white text-[14px] font-semibold">
                  Save Age & Safeguarding Rules
                </button>
              </form>
            </section>

            <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-3">
              <h2 className="text-[19px] font-bold">Privacy & Consent Ledger</h2>
              {trustOverview ? (
                <pre className="text-[12px] bg-[#FAF8F5] p-3 rounded-xl border border-[#E5E0D8] overflow-auto max-h-72">
                  {JSON.stringify(trustOverview, null, 2)}
                </pre>
              ) : (
                <p className="text-[13.5px] text-gray-500">Sign in to inspect your ConsentRecord audit trail and privacy defaults.</p>
              )}
            </section>
          </div>
        )}

        {/* TAB: ADMIN & FEATURE FLAGS */}
        {activeTab === 'admin' && (
          <section className="bg-white rounded-2xl border border-[#E5E0D8] p-6 space-y-4">
            <h2 className="text-[20px] font-bold">Admin Console — Feature Flags & RBAC Governance</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {flags.map((flag) => (
                <div key={flag.key} className="p-3.5 rounded-xl border border-gray-200 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[14px]">{flag.key}</div>
                    <div className="text-[12px] text-gray-500">{flag.description}</div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[12px] font-bold px-2.5 py-1 rounded-full ${
                      flag.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {flag.enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
};
