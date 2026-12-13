import { useEffect, useState } from 'react';
import { githubOverview } from '../../api.js';
import { useAppState } from '../../store.js';
import { setGithubSetting } from './stateActions.js';
import { relativeTime, repoColor } from '../claude/githubNews.js';

/** Nastavenia Vývoj: GitHub login a farby repozitárov v ľavom sheete. */
export default function GithubSection() {
  const github = useAppState((s) => s.settings.github) || {};
  const login = (github.login || '').trim();
  const colors = github.repoColors || {};
  const [draft, setDraft] = useState(login);
  const [repos, setRepos] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => setDraft(login), [login]);

  const load = async (who = login) => {
    setLoading(true);
    setError(null);
    try {
      const d = await githubOverview(who);
      setRepos(d.repos || []);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (login) load(login);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveLogin = () => {
    const value = draft.trim();
    setDraft(value);
    setGithubSetting('login', value);
    return value;
  };

  const setColor = (fullName, color) => setGithubSetting('repoColors', { ...colors, [fullName]: color });
  const resetColor = (fullName) => {
    const next = { ...colors };
    delete next[fullName];
    setGithubSetting('repoColors', next);
  };

  return (
    <section className="st-section">
      <h2 className="st-h2">GitHub / Vývoj</h2>
      <p className="st-hint">
        Ľavý sheet „Vývoj“ ukazuje repozitáre zoradené podľa poslednej zmeny, ich commity a hľadanie
        naprieč celým účtom. Farby repozitárov sa používajú v zozname aj vo výsledkoch hľadania.
      </p>

      <div className="st-card">
        <label className="st-field">
          <span className="st-field-label">GitHub login</span>
          <span className="st-hint">Účet, z ktorého sa čítajú repozitáre a commity (cez prihlásený `gh`).</span>
          <div className="st-inline">
            <input
              className="st-input"
              value={draft}
              spellCheck={false}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={saveLogin}
              placeholder="tvoj-login"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const value = saveLogin();
                  if (value) load(value);
                }
              }}
            />
            <button
              type="button"
              className="st-btn"
              onClick={() => {
                const value = saveLogin();
                if (value) load(value);
              }}
              disabled={loading || !draft.trim()}
            >
              {loading ? 'Načítavam…' : 'Načítať repozitáre'}
            </button>
          </div>
        </label>
        {error && <p className="st-hint err">{error}</p>}
      </div>

      <div className="st-card">
        <span className="st-field-label">Farby repozitárov</span>
        <span className="st-hint">
          Bez nastavenia má repozitár stabilnú farbu z palety. Zmena sa prejaví hneď v sheete.
        </span>
        {!repos && !loading && !error && <span className="st-hint">Zoznam sa nenačítal.</span>}
        <div className="st-github-repos">
          {(repos || []).map((r) => {
            const color = repoColor(r.fullName, colors);
            const custom = colors[r.fullName];
            return (
              <div key={r.fullName} className="st-github-repo">
                <input
                  type="color"
                  value={color.slice(0, 7)}
                  aria-label={`Farba ${r.fullName}`}
                  onChange={(e) => setColor(r.fullName, e.target.value)}
                />
                <div className="st-github-repo-text">
                  <span className="st-github-repo-name">
                    {r.fullName}
                    {r.private && <span className="st-github-repo-private">private</span>}
                  </span>
                  <span className="st-hint">
                    {r.latest?.title || r.description || 'bez commitov'}
                    {r.latest?.date ? ` · ${relativeTime(r.latest.date)}` : ''}
                  </span>
                </div>
                {custom && (
                  <button type="button" className="st-btn small" onClick={() => resetColor(r.fullName)}>
                    Predvolená
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
