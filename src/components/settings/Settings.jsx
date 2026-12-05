import { useState } from 'react';
import AppearanceSection from './AppearanceSection.jsx';
import TemplatesSection from './TemplatesSection.jsx';
import GeneralSection from './GeneralSection.jsx';
import AccountSection from './AccountSection.jsx';
import RemoteSection from './RemoteSection.jsx';
import GithubSection from './GithubSection.jsx';

const SECTIONS = [
  ['appearance', 'Vzhľad'],
  ['templates', 'Šablóny'],
  ['general', 'Všeobecné'],
  ['github', 'GitHub / Vývoj'],
  ['remote', 'Remote (mobil)'],
  ['account', 'Účet a predplatné 🔒'],
];

export default function Settings({ onOpenLoginTab, initialSection = 'appearance' }) {
  const [section, setSection] = useState(initialSection);

  return (
    <div className="st-root">
      <nav className="st-nav">
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" className={`st-nav-item${section === id ? ' active' : ''}`} onClick={() => setSection(id)}>
            {label}
          </button>
        ))}
      </nav>
      <div className="st-content">
        <div className="st-content-inner">
          {section === 'appearance' && <AppearanceSection />}
          {section === 'templates' && <TemplatesSection />}
          {section === 'general' && <GeneralSection />}
          {section === 'github' && <GithubSection />}
          {section === 'remote' && <RemoteSection />}
          {/* odchod zo sekcie = unmount = pinLock() */}
          {section === 'account' && <AccountSection onOpenLoginTab={onOpenLoginTab} />}
        </div>
      </div>
    </div>
  );
}
