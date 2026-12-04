import { useEffect, useState } from 'react';
import Home from './pages/Home';
import NidPrint from './pages/NidPrint';

export type Route = 'home' | 'scanner' | 'editor' | 'nid' | 'birth' | 'pdf' | 'print' | 'recent' | 'settings';

export const NAV: { id: Route; label: string; en: string; icon: string; ready: boolean; stage?: string }[] = [
  { id: 'home', label: 'হোম', en: 'Home', icon: '⌂', ready: true },
  { id: 'nid', label: 'NID প্রিন্ট', en: 'NID Print', icon: '🪪', ready: true },
  { id: 'birth', label: 'জন্ম সনদ', en: 'Birth Certificate', icon: '📜', ready: false, stage: 'ধাপ ২' },
  { id: 'scanner', label: 'স্ক্যানার', en: 'Scanner', icon: '📷', ready: false, stage: 'ধাপ ৩' },
  { id: 'editor', label: 'ইমেজ এডিটর', en: 'Image Editor', icon: '🖼', ready: false, stage: 'ধাপ ৩' },
  { id: 'pdf', label: 'PDF টুলস', en: 'PDF Tools', icon: '📑', ready: false, stage: 'ধাপ ৪' },
  { id: 'print', label: 'প্রিন্ট সেন্টার', en: 'Print Center', icon: '🖨', ready: false, stage: 'ধাপ ৫' },
  { id: 'recent', label: 'সাম্প্রতিক ফাইল', en: 'Recent Files', icon: '🕘', ready: false, stage: 'ধাপ ৫' },
  { id: 'settings', label: 'সেটিংস', en: 'Settings', icon: '⚙', ready: false, stage: 'ধাপ ৫' },
];

function readRoute(): Route {
  const h = window.location.hash.replace(/^#\/?/, '') as Route;
  return NAV.some((n) => n.id === h && n.ready) ? h : 'home';
}

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  useEffect(() => {
    const on = () => setRoute(readRoute());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (r: Route) => { window.location.hash = `/${r}`; };

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">
          <div className="logo">DS</div>
          <div>
            <div className="brand-name">DocuSmart Web</div>
            <div className="brand-sub">ডকুমেন্ট প্রসেসিং ও প্রিন্ট</div>
          </div>
        </div>
        <ul>
          {NAV.map((n) => (
            <li key={n.id}>
              <button
                className={`nav-item ${route === n.id ? 'on' : ''}`}
                onClick={() => n.ready && go(n.id)}
                disabled={!n.ready}
                title={n.ready ? n.en : `${n.en} — এখনো তৈরি হয়নি (${n.stage})`}
              >
                <span className="nav-icon">{n.icon}</span>
                <span className="nav-label">{n.label}</span>
                {!n.ready && <span className="soon">{n.stage}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="privacy">🔒 সব ছবি ও PDF এই কম্পিউটারেই প্রসেস হয়। কোনো ফাইল ইন্টারনেটে আপলোড হয় না।</div>
      </nav>
      <main className="main">
        {route === 'home' && <Home go={go} />}
        {route === 'nid' && <NidPrint />}
      </main>
    </div>
  );
}
