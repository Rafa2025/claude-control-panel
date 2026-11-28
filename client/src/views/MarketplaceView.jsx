import React, { useState } from 'react';
import SubTabs from '../components/SubTabs.jsx';
import PluginDiscovery from '../components/PluginDiscovery.jsx';
import SkillsMarketplace from './SkillsMarketplace.jsx';

const TABS = [
  { id: 'plugins', label: 'Plugins' },
  { id: 'skills', label: 'Skills' },
];

export default function MarketplaceView({ active = true }) {
  const [tab, setTab] = useState('plugins');
  const [flash, setFlash] = useState(null);
  return (
    <div>
      <SubTabs tabs={TABS} value={tab} onChange={setTab} />
      {flash && <p className="flash-msg" onClick={() => setFlash(null)}>{flash}</p>}
      {/* Both stay mounted so searches and scan results survive switching. */}
      <div hidden={tab !== 'plugins'}>
        <PluginDiscovery onInstalled={(p) => setFlash(`✓ ${p.name} installed`)} />
      </div>
      <div hidden={tab !== 'skills'}>
        <SkillsMarketplace active={active && tab === 'skills'} />
      </div>
    </div>
  );
}
