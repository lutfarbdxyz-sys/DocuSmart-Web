import { NAV, type Route } from '../App';

export default function Home({ go }: { go: (r: Route) => void }) {
  const tools = NAV.filter((n) => n.id !== 'home');
  return (
    <div className="page">
      <header className="page-head">
        <h2>DocuSmart Web</h2>
        <p className="muted">দোকানের প্রতিদিনের ডকুমেন্ট কাজ — ক্রপ, সোজা করা, এনহান্স, A4 PDF ও প্রিন্ট — Photoshop ছাড়াই, ব্রাউজারে।</p>
      </header>
      <div className="tiles">
        {tools.map((t) => (
          <button key={t.id} className={`tile ${t.ready ? '' : 'disabled'}`} disabled={!t.ready} onClick={() => go(t.id)}>
            <span className="tile-icon">{t.icon}</span>
            <span className="tile-title">{t.label}</span>
            <span className="tile-en">{t.en}</span>
            <span className={`tile-status ${t.ready ? 'ok' : ''}`}>{t.ready ? 'চালু আছে' : `এখনো তৈরি হয়নি — ${t.stage}`}</span>
          </button>
        ))}
      </div>
      <div className="card note">
        <b>কাজের অবস্থা:</b> এখন শুধু <b>NID প্রিন্ট</b> চালু আছে (ধাপ ১)। বাকি টুলগুলো পরের ধাপে তৈরি হবে; তৈরি না হওয়া পর্যন্ত সেগুলো বন্ধ থাকবে।
      </div>
    </div>
  );
}
